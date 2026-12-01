import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient, User} from '@prisma/client'

import {getSdk} from '../src/prisma-api'

type Candidate = Pick<User, 'id' | 'email' | 'name'>

const existing = {id: 'existing', email: 'member@example.test', name: 'Old'}
const other = {id: 'other', email: 'other@example.test', name: null}

async function withCandidates(
  candidates: Candidate[],
  run: (
    findOrCreateUser: ReturnType<typeof getSdk>['findOrCreateUser'],
  ) => Promise<void>,
) {
  // This test substitutes DB results. No query can reach a database.
  const prisma = new PrismaClient({
    datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
  })
  prisma.$use(async ({model, action, args}) => {
    assert.equal(model, 'User')
    switch (action) {
      case 'findMany':
        assert.deepEqual(args.where, {email: existing.email})
        return candidates
      case 'create':
        assert.deepEqual(candidates, [])
        return {id: 'new', ...args.data}
      case 'update': {
        const candidate = candidates.find(({id}) => id === args.where.id)
        assert.equal(candidate, existing)
        return {...candidate, ...args.data}
      }
      default:
        assert.fail(`Unexpected User action: ${action}`)
    }
  })
  try {
    await run(getSdk({ctx: {prisma}}).findOrCreateUser)
  } finally {
    await prisma.$disconnect()
  }
}

test('findOrCreateUser updates only the exact match and returns it as existing', async () => {
  await withCandidates([other, existing], async (findOrCreateUser) => {
    assert.deepEqual(await findOrCreateUser(' MEMBER@EXAMPLE.TEST ', 'New'), {
      user: {...existing, name: 'New'},
      isNewUser: false,
    })
  })
})

test('findOrCreateUser creates a user when the candidate set is empty', async () => {
  await withCandidates([], async (findOrCreateUser) => {
    assert.deepEqual(await findOrCreateUser(existing.email, 'New'), {
      user: {id: 'new', email: existing.email, name: 'New'},
      isNewUser: true,
    })
  })
})

test('findOrCreateUser refuses a nonempty candidate set without an exact match', async () => {
  await withCandidates([other], async (findOrCreateUser) => {
    await assert.rejects(findOrCreateUser(existing.email, 'New'), {
      name: 'FoldedEmailCollisionError',
      message: 'Email identity is ambiguous',
    })
  })
})

test('findOrCreateUser refuses multiple exact matches', async () => {
  await withCandidates(
    [existing, {...existing, id: 'duplicate'}],
    async (findOrCreateUser) => {
      await assert.rejects(findOrCreateUser(existing.email), {
        name: 'FoldedEmailCollisionError',
      })
    },
  )
})
