import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'

import {PrismaAdapter} from '../../skill-api/src/server/skill-next-auth-prisma-adapter'
import {getSdk} from '../src/prisma-api'

const staff = {id: 'staff', email: 'staff@egghead.test'}
const collation = new Intl.Collator('en', {sensitivity: 'base'})

test('verification token requires the exact stored identifier', async () => {
  const prisma = new PrismaClient({
    datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
  })
  const row = {
    identifier: 'staff@eggheäd.test',
    token: 'synthetic-verification-token',
    createdAt: new Date(),
    expires: new Date(Date.now() + 60_000),
  }
  prisma.$use(async ({model, action, args}) => {
    assert.equal(model, 'VerificationToken')
    assert.equal(action, 'findFirst')
    const {identifier, token} = args.where
    return token === row.token &&
      collation.compare(identifier, row.identifier) === 0
      ? row
      : null
  })

  try {
    const {useVerificationToken} = PrismaAdapter(prisma)
    assert.ok(useVerificationToken)
    assert.equal(
      await useVerificationToken({identifier: staff.email, token: row.token}),
      null,
    )
    assert.deepEqual(
      await useVerificationToken({
        identifier: row.identifier,
        token: row.token,
      }),
      row,
    )
  } finally {
    await prisma.$disconnect()
  }
})

for (const caller of ['adapter', 'sdk'] as const) {
  test(`${caller}: exact email identity`, async (t) => {
    const lookup = async (email: string, candidates: (typeof staff)[]) => {
      const prisma = new PrismaClient({
        datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
      })
      prisma.$use(async ({model, action, args}) => {
        assert.equal(model, 'User')
        assert.ok(action === 'findMany' || action === 'findUnique')
        const matches = candidates.filter(
          (user) =>
            collation.compare(user.email.trim(), args.where.email) === 0,
        )
        return action === 'findMany' ? matches : matches[0] ?? null
      })

      try {
        const getUserByEmail =
          caller === 'adapter'
            ? PrismaAdapter(prisma).getUserByEmail
            : getSdk({ctx: {prisma}}).getUserByEmail
        assert.ok(getUserByEmail)
        return await getUserByEmail(email)
      } finally {
        await prisma.$disconnect()
      }
    }

    await t.test(
      'rejects a collation match with a different accent',
      async () => {
        assert.equal(await lookup('staff@eggheäd.test', [staff]), null)
      },
    )

    await t.test(
      'finds the exact address with uppercase letters and spaces',
      async () => {
        assert.deepEqual(await lookup(' STAFF@EGGHEAD.TEST ', [staff]), staff)
      },
    )

    await t.test('rejects duplicate normalized candidates', async () => {
      assert.equal(
        await lookup(staff.email, [
          staff,
          {id: 'duplicate', email: ' STAFF@EGGHEAD.TEST '},
        ]),
        null,
      )
    })

    await t.test('accepts canonical Unicode equivalence', async () => {
      const user = {...staff, email: 'staff@eggheäd.test'}
      assert.deepEqual(await lookup('STAFF@EGGHEA\u0308D.TEST', [user]), user)
    })
  })
}
