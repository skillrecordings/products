import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'
import {getSdk} from '../src/prisma-api'

const notText: any[] = [
  undefined,
  null,
  '',
  7,
  true,
  {},
  {a: 'x'},
  {a: {b: 'x'}},
  ['a', 'b'],
]

type Sdk = ReturnType<typeof getSdk>

/** Runs one call and says which rows it asked for. */
async function lookup(run: (sdk: Sdk) => Promise<unknown>) {
  const asked: unknown[] = []
  const prisma = new PrismaClient({
    datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
  })
  prisma.$use(async ({model, action, args}) => {
    asked.push([model, action, args.where])
    return action === 'findMany' ? [] : {id: 'row'}
  })
  try {
    return {asked, answer: await run(getSdk({ctx: {prisma}}))}
  } finally {
    await prisma.$disconnect()
  }
}

const lookups: [string, (sdk: Sdk, id: any) => Promise<unknown>, unknown][] = [
  ['getPurchaseWithUser', (sdk, id) => sdk.getPurchaseWithUser(id), null],
]

for (const [name, run, nothing] of lookups) {
  test(`${name} looks up a text id`, async () => {
    const {asked} = await lookup((sdk) => run(sdk, 'id'))
    assert.notEqual(asked.length, 0)
  })

  for (const id of notText) {
    test(`${name} asks for nothing without one: ${JSON.stringify(
      id,
    )}`, async () => {
      assert.deepEqual(await lookup((sdk) => run(sdk, id)), {
        asked: [],
        answer: nothing,
      })
    })
  }
}
