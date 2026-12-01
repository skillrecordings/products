import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {PrismaClient} from '@prisma/client'

import {recordNewPurchase} from '../../commerce-server/src/record-new-purchase'
import {defaultContext as checkoutContext} from '../dist'
import {defaultContext as stripeContext} from '../../stripe-sdk/dist'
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
        await prisma.purchase.count(),
        0,
        'Purchase table must be empty',
      )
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
      await t.test(
        'findOrCreateUser refuses a folded match without inserting',
        (caseTest) => proveFindOrCreateUser(prisma, caseTest),
      )
      await t.test(
        'checkout refuses a folded buyer without writing a purchase',
        (caseTest) => proveCheckout(prisma, caseTest),
      )
      await t.test(
        'email callback never returns the folded member',
        (caseTest) => proveEmailCallback(prisma, caseTest),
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

const memberEmail = 'member@example.test'
const foldedEmail = 'mémber@example.test'

async function seedMember(prisma: PrismaClient, t: TestContext) {
  const member = await prisma.user.create({
    data: {email: memberEmail},
    select: {id: true, email: true},
  })
  t.after(async () => {
    await prisma.user.deleteMany({
      where: {email: {in: [memberEmail, foldedEmail]}},
    })
  })
  return member
}

function assertEmailCollision(error: unknown) {
  assert.ok(error instanceof Error)
  assert.equal(error.name, 'FoldedEmailCollisionError')
}

async function proveFindOrCreateUser(prisma: PrismaClient, t: TestContext) {
  const member = await seedMember(prisma, t)
  const {findOrCreateUser} = getSdk({ctx: {prisma}})
  for (const input of [memberEmail, memberEmail.toUpperCase()]) {
    const {user, isNewUser} = await findOrCreateUser(input)
    assert.equal(user.id, member.id)
    assert.equal(isNewUser, false)
  }

  const [outcome] = await Promise.allSettled([findOrCreateUser(foldedEmail)])
  const users = await prisma.user.findMany({select: {id: true, email: true}})
  t.diagnostic(
    `findOrCreateUser: exact and uppercase reused member; folded input ${outcome.status}; users=${users.length}`,
  )
  assert.deepEqual(users, [member])
  assert.equal(outcome.status, 'rejected', 'Folded lookup returned a user')
  assertEmailCollision(outcome.reason)
}

async function proveCheckout(prisma: PrismaClient, t: TestContext) {
  const member = await seedMember(prisma, t)
  const merchantAccount = await prisma.merchantAccount.create({data: {}})
  t.after(async () => {
    await prisma.merchantAccount.delete({where: {id: merchantAccount.id}})
  })
  const productIdentifier = 'prod_email_identity_fixture'
  const product = await prisma.product.create({
    data: {
      name: 'Synthetic product',
      merchantProducts: {
        create: {
          identifier: productIdentifier,
          merchantAccount: {connect: {id: merchantAccount.id}},
        },
      },
    },
  })
  t.after(async () => {
    await prisma.product.delete({where: {id: product.id}})
  })
  const chargeIdentifier = 'ch_email_identity_fixture'
  const charge = t.mock.method(
    stripeContext.stripe.charges,
    'retrieve',
    async (id: string) => {
      assert.equal(id, chargeIdentifier)
      return {
        amount: 1000,
        balance_transaction: {net: 970, fee: 30},
        amount_refunded: 0,
      }
    },
  )

  // Checkout gets its database from the package's default context, not the
  // source SDK imported by this test. Override it with the validated fixture URL.
  const previousPrisma = checkoutContext.prisma
  checkoutContext.prisma = prisma
  try {
    const [outcome] = await Promise.allSettled([
      recordNewPurchase('cs_email_identity_fixture', {
        paymentProvider: {
          name: 'stripe',
          paymentClient: stripeContext.stripe,
          getPurchaseInfo: async () => ({
            customerIdentifier: 'cus_email_identity_fixture',
            email: foldedEmail,
            name: null,
            productIdentifier,
            product: {name: product.name},
            chargeIdentifier,
            quantity: 1,
            chargeAmount: 1000,
            purchaseType: 'NEW_INDIVIDUAL_PURCHASE',
          }),
        },
      }),
    ])
    const users = await prisma.user.findMany({select: {id: true, email: true}})
    const purchases = await prisma.purchase.count({where: {userId: member.id}})
    t.diagnostic(
      `checkout: ${outcome.status}; users=${
        users.length
      }; member purchases=${purchases}; Stripe charge calls=${charge.mock.callCount()}`,
    )
    assert.deepEqual(users, [member])
    assert.equal(purchases, 0)
    assert.equal(outcome.status, 'rejected', 'Folded checkout completed')
    assertEmailCollision(outcome.reason)
    assert.equal(charge.mock.callCount(), 0)
  } finally {
    checkoutContext.prisma = previousPrisma
  }
}

async function proveEmailCallback(prisma: PrismaClient, t: TestContext) {
  const member = await seedMember(prisma, t)
  const token = 'synthetic-email-callback-token'
  await prisma.verificationToken.create({
    data: {
      identifier: foldedEmail,
      token,
      expires: new Date(Date.now() + 60_000),
    },
  })
  t.after(async () => {
    await prisma.verificationToken.deleteMany({where: {token}})
  })
  const {useVerificationToken, getUserByEmail, createUser} =
    PrismaAdapter(prisma)
  assert.ok(useVerificationToken && getUserByEmail && createUser)

  const verification = await useVerificationToken({
    identifier: foldedEmail,
    token,
  })
  assert.equal(verification?.identifier, foldedEmail)
  assert.equal(verification.token, token)
  assert.ok(!('id' in verification))
  const foundUser = await getUserByEmail(foldedEmail)
  t.diagnostic(
    `callback exact token accepted; lookup ${
      foundUser?.id === member.id
        ? 'returned member'
        : foundUser
        ? 'returned another user'
        : 'null'
    }`,
  )
  assert.equal(foundUser, null)
  await assert.rejects(
    async () => createUser({email: foldedEmail, emailVerified: new Date()}),
    {code: 'P2002'},
  )
  assert.deepEqual(
    await prisma.user.findMany({select: {id: true, email: true}}),
    [member],
  )
  t.diagnostic(
    'callback createUser rejected on unique email index (P2002); only the seeded member remains',
  )
}
