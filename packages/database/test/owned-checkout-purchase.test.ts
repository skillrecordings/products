import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'
import {getSdk} from '../src/prisma-api'

const ownerSelect = {
  id: true,
  userId: true,
  productId: true,
  totalAmount: true,
  createdAt: true,
  merchantChargeId: true,
  bulkCouponId: true,
  product: {select: {name: true}},
  merchantSession: {select: {identifier: true}},
  merchantCharge: {select: {identifier: true}},
}
const guestSelect = {
  merchantChargeId: true,
  merchantCharge: {select: {identifier: true}},
  merchantSession: {select: {identifier: true}},
}
const receipt = {
  id: 'receipt',
  userId: 'owner',
  merchantChargeId: 'invoice',
  merchantCharge: {identifier: 'charge'},
  merchantSession: {identifier: 'session'},
}
const different = {
  ...receipt,
  id: 'different',
  merchantChargeId: 'not-this-invoice',
}

async function withRows(
  rows: (typeof receipt)[],
  expectedAction: string,
  expectedArgs: unknown,
  run: (sdk: ReturnType<typeof getSdk>) => Promise<void>,
) {
  const prisma = new PrismaClient({
    datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
  })
  prisma.$use(async ({model, action, args}) => {
    assert.equal(model, 'Purchase')
    assert.equal(action, expectedAction)
    assert.deepEqual(args, expectedArgs)
    const where = args.where
    const matches = rows.filter(
      (row) =>
        (!where.userId || row.userId === where.userId) &&
        (!where.id || row.id === where.id) &&
        (!where.merchantSession ||
          row.merchantSession.identifier ===
            where.merchantSession.identifier) &&
        (!where.merchantCharge ||
          row.merchantCharge.identifier === where.merchantCharge.identifier),
    )
    return action === 'findUnique'
      ? matches[0] ?? null
      : matches.slice(0, args.take)
  })
  try {
    await run(getSdk({ctx: {prisma}}))
  } finally {
    await prisma.$disconnect()
  }
}

test('explicit owned purchase ID selects one receipt without using session', async () => {
  await withRows(
    [different, receipt],
    'findUnique',
    {
      where: {id: 'receipt'},
      select: ownerSelect,
    },
    async (sdk) =>
      assert.deepEqual(
        await sdk.getOwnedCheckoutPurchase('owner', {purchaseId: 'receipt'}),
        receipt,
      ),
  )
})

const ownerArgs = {
  where: {userId: 'owner', merchantSession: {identifier: 'session'}},
  select: ownerSelect,
  take: 2,
}

test('two owned purchases on one session are ambiguous even with different charges', async () => {
  await withRows(
    [receipt, {...different, merchantCharge: {identifier: 'other-charge'}}],
    'findMany',
    ownerArgs,
    async (sdk) =>
      assert.deepEqual(
        await sdk.getOwnedCheckoutPurchase('owner', {sessionId: 'session'}),
        {kind: 'ambiguous'},
      ),
  )
})

test('an unowned purchase on the same session cannot enter the owner result', async () => {
  await withRows(
    [{...different, userId: 'stranger'}, receipt],
    'findMany',
    ownerArgs,
    async (sdk) =>
      assert.deepEqual(
        await sdk.getOwnedCheckoutPurchase('owner', {sessionId: 'session'}),
        receipt,
      ),
  )
})

const guestArgs = {
  where: {
    merchantCharge: {identifier: 'charge'},
    merchantSession: {identifier: 'session'},
  },
  select: guestSelect,
  take: 2,
}

test('sharing a charge alone or a session alone does not match the pair', async () => {
  await withRows(
    [
      {...different, merchantSession: {identifier: 'other-session'}},
      {...different, merchantCharge: {identifier: 'other-charge'}},
      receipt,
    ],
    'findMany',
    guestArgs,
    async (sdk) =>
      assert.equal(
        await sdk.getGuestCheckoutInvoice('charge', 'session'),
        'invoice',
      ),
  )
})

test('two purchases with the same charge and session expose no invoice', async () => {
  await withRows(
    [receipt, {...different, userId: 'stranger'}],
    'findMany',
    guestArgs,
    async (sdk) =>
      assert.equal(
        await sdk.getGuestCheckoutInvoice('charge', 'session'),
        null,
      ),
  )
})

test('zero purchases with the exact charge and session expose no invoice', async () => {
  await withRows([], 'findMany', guestArgs, async (sdk) =>
    assert.equal(await sdk.getGuestCheckoutInvoice('charge', 'session'), null),
  )
})

test('a purchase ID that belongs to someone else finds nothing', async () => {
  await withRows(
    [{...receipt, userId: 'stranger'}],
    'findUnique',
    {where: {id: 'receipt'}, select: ownerSelect},
    async (sdk) =>
      assert.equal(
        await sdk.getOwnedCheckoutPurchase('owner', {purchaseId: 'receipt'}),
        null,
      ),
  )
})
