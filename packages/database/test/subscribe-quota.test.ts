import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'
import {getSdk} from '../src/prisma-api'

const expiresAt = new Date('2026-12-11T00:00:00.000Z')
const buckets = [3, 10, 1, 2].map((limit, i) => ({
  bucketKey: `${i}`.repeat(64),
  limit,
  expiresAt,
}))

function store(counts: number[], updateCount = buckets.length) {
  const operations: unknown[] = []
  let checked = 0
  const transaction = {
    async $executeRaw(query: TemplateStringsArray, key: string, expiry: Date) {
      assert.match(
        query.join(' '),
        /INSERT INTO SubscribeRateBucket[\s\S]*ON DUPLICATE KEY UPDATE/,
      )
      assert.equal(expiry, expiresAt)
      operations.push(['lock', key])
    },
    async $queryRaw(query: TemplateStringsArray, key: string) {
      assert.match(query.join(' '), /WHERE bucketKey =\s+FOR UPDATE/)
      operations.push(['read', key])
      return [{count: counts[checked++]}]
    },
    subscribeRateBucket: {
      async updateMany(args: unknown) {
        operations.push(['increment', args])
        return {count: updateCount}
      },
    },
  }
  const prisma = {
    $transaction: (run: (tx: typeof transaction) => Promise<unknown>) =>
      run(transaction),
  } as unknown as PrismaClient
  return {operations, reserve: getSdk({ctx: {prisma}}).reserveSubscribeQuota}
}

test('reserves all four buckets in one transaction after locking and checking each', async () => {
  const fixture = store([2, 9, 0, 1])
  assert.deepEqual(await fixture.reserve(buckets), {allowed: true})
  assert.deepEqual(fixture.operations, [
    ...buckets.flatMap(({bucketKey}) => [
      ['lock', bucketKey],
      ['read', bucketKey],
    ]),
    [
      'increment',
      {
        where: {bucketKey: {in: buckets.map(({bucketKey}) => bucketKey)}},
        data: {count: {increment: 1}},
      },
    ],
  ])
})

test('late recipient refusal increments neither the IP quotas nor recipient quotas', async () => {
  const fixture = store([2, 9, 0, 2])
  assert.deepEqual(await fixture.reserve(buckets), {allowed: false, expiresAt})
  assert.deepEqual(
    fixture.operations,
    buckets.flatMap(({bucketKey}) => [
      ['lock', bucketKey],
      ['read', bucketKey],
    ]),
  )
})

test('an incomplete reservation rejects the transaction rather than allowing Kit', async () => {
  await assert.rejects(
    store([0, 0, 0, 0], 3).reserve(buckets),
    /reservation incomplete/,
  )
})
