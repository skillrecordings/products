import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'

import {PrismaAdapter} from '../../skill-api/src/server/skill-next-auth-prisma-adapter'
import {getSdk} from '../src/prisma-api'

// Run once per collation on a fresh MySQL 8 instance. In each scratch schema,
// apply DDL from `prisma migrate diff --from-empty --to-schema-datamodel
// prisma/schema.prisma --script` without the generated table-level collation
// clauses, so the tables inherit the database default. Verify with `prisma db push`.
// EMAIL_IDENTITY_MYSQL_URL=mysql://root@127.0.0.1:47327/products_email_identity \
//   pnpm --filter @skillrecordings/database exec tsx --test test/email-identity.mysql.test.ts
// Never point this test at a shared instance.
const url = process.env.EMAIL_IDENTITY_MYSQL_URL

test(
  'exact email identity under MySQL 8 collations',
  {skip: !url},
  async (t) => {
    assert.ok(url)
    const target = new URL(url)
    assert.equal(target.protocol, 'mysql:')
    assert.equal(target.hostname, '127.0.0.1')
    assert.ok(Number(target.port) >= 1024 && target.port !== '3306')
    assert.ok(
      ['/products_email_identity', '/products_email_identity_unicode'].includes(
        target.pathname,
      ),
      'Use a dedicated fixture schema',
    )
    assert.equal(target.search, '')

    const prisma = new PrismaClient({datasourceUrl: url})
    try {
      const [database] = await prisma.$queryRaw<
        {version: string; collation: string}[]
      >`SELECT VERSION() AS version, @@collation_database AS collation`
      assert.match(database.version, /^8\.0\./)
      assert.ok(
        ['utf8mb4_unicode_ci', 'utf8mb4_0900_ai_ci'].includes(
          database.collation,
        ),
        `Unexpected database default: ${database.collation}`,
      )
      assert.equal(await prisma.user.count(), 0, 'User table must be empty')
      assert.equal(
        await prisma.verificationToken.count(),
        0,
        'VerificationToken table must be empty',
      )
      t.diagnostic(
        `MySQL ${database.version}; database default ${database.collation}`,
      )

      await t.test('exact user email', (caseTest) =>
        proveLookup(
          prisma,
          database.collation,
          caseTest.diagnostic.bind(caseTest),
        ),
      )
      await t.test('exact verification token identifier', (caseTest) =>
        proveVerificationToken(
          prisma,
          database.collation,
          caseTest.diagnostic.bind(caseTest),
        ),
      )
    } finally {
      await prisma.$disconnect()
    }
  },
)

async function proveLookup(
  prisma: PrismaClient,
  collation: string,
  diagnostic: (text: string) => void,
) {
  const [column] = await prisma.$queryRaw<{collation: string}[]>`
    SELECT COLLATION_NAME AS collation FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'User' AND COLUMN_NAME = 'email'
  `
  assert.equal(column.collation, collation)

  const user = await prisma.user.create({data: {email: 'staff@egghead.test'}})
  try {
    const lookAlike = 'staff@eggheäd.test'
    const old = await prisma.user.findUnique({where: {email: lookAlike}})
    assert.equal(old?.id, user.id)
    diagnostic(
      `User.email ${column.collation}: old findUnique(${lookAlike}) → ${old.email}`,
    )

    const adapter = PrismaAdapter(prisma)
    const sdk = getSdk({ctx: {prisma}})
    for (const [caller, lookup] of [
      ['adapter', adapter.getUserByEmail],
      ['SDK', sdk.getUserByEmail],
    ] as const) {
      assert.ok(lookup)
      assert.equal(await lookup(lookAlike), null)
      const exact = await lookup(user.email)
      assert.equal(exact?.id, user.id)
      assert.equal(exact.email, user.email)
      assert.equal((await lookup(' STAFF@EGGHEAD.TEST '))?.id, user.id)
      diagnostic(
        `${caller}: ${lookAlike} → null; ${user.email} → ${exact.email}; mixed case and spaces → same user`,
      )
    }
    assert.deepEqual((await sdk.getUserByEmail(user.email))?.purchases, [])
  } finally {
    await prisma.user.delete({where: {id: user.id}})
  }
}

async function proveVerificationToken(
  prisma: PrismaClient,
  collation: string,
  diagnostic: (text: string) => void,
) {
  const [column] = await prisma.$queryRaw<{collation: string}[]>`
    SELECT COLLATION_NAME AS collation FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'VerificationToken' AND COLUMN_NAME = 'identifier'
  `
  assert.equal(column.collation, collation)
  diagnostic(`VerificationToken.identifier inherits ${column.collation}`)

  const {identifier, token} = await prisma.verificationToken.create({
    data: {
      identifier: 'staff@eggheäd.test',
      token: 'synthetic-verification-token',
      expires: new Date(Date.now() + 60_000),
    },
  })

  try {
    const {useVerificationToken} = PrismaAdapter(prisma)
    assert.ok(useVerificationToken)
    const mismatched = await useVerificationToken({
      identifier: 'staff@egghead.test',
      token,
    })
    diagnostic(
      `different identifier → ${
        mismatched === null ? 'null' : mismatched?.identifier
      }`,
    )
    assert.equal(mismatched, null)
    const exact = await useVerificationToken({identifier, token})
    assert.equal(exact?.identifier, identifier)
    assert.equal(exact.token, token)
    diagnostic('exact identifier → original token')
  } finally {
    await prisma.verificationToken.deleteMany({where: {token}})
  }
}
