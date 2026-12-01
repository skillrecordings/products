import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'

import {PrismaAdapter} from '../../skill-api/src/server/skill-next-auth-prisma-adapter'
import {getSdk} from '../src/prisma-api'

// Apply prisma db push to a fresh MySQL 8 instance before running this test:
// EMAIL_IDENTITY_MYSQL_URL=mysql://root@127.0.0.1:47327/products_email_identity \
//   pnpm --filter @skillrecordings/database exec tsx --test test/email-identity.mysql.test.ts
// This test alters the User table. Never point it at a shared instance.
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
    assert.equal(target.pathname, '/products_email_identity')
    assert.equal(target.search, '')

    const prisma = new PrismaClient({datasourceUrl: url})
    try {
      const [database] = await prisma.$queryRaw<
        {version: string; collation: string}[]
      >`SELECT VERSION() AS version, @@collation_database AS collation`
      assert.match(database.version, /^8\.0\./)
      assert.equal(database.collation, 'utf8mb4_0900_ai_ci')
      assert.equal(await prisma.user.count(), 0, 'User table must be empty')
      t.diagnostic(
        `MySQL ${database.version}; database default ${database.collation}`,
      )

      await prisma.$executeRaw`ALTER TABLE \`User\` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      await t.test('production utf8mb4_unicode_ci', (caseTest) =>
        proveLookup(
          prisma,
          'utf8mb4_unicode_ci',
          caseTest.diagnostic.bind(caseTest),
        ),
      )

      await prisma.$executeRaw`ALTER TABLE \`User\` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
      await t.test('MySQL 8 default utf8mb4_0900_ai_ci', (caseTest) =>
        proveLookup(
          prisma,
          'utf8mb4_0900_ai_ci',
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
