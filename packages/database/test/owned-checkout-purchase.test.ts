import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PrismaClient} from '@prisma/client'
import {getSdk} from '../src/prisma-api'

const select = {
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

for (const [reference, where] of [
  [{purchaseId: 'receipt'}, {userId: 'owner', id: 'receipt'}],
  [
    {sessionId: 'session'},
    {userId: 'owner', merchantSession: {identifier: 'session'}},
  ],
] as const) {
  test(`checkout receipt lookup is scoped to the owner and ${
    Object.keys(reference)[0]
  }`, async () => {
    const prisma = new PrismaClient({
      datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
    })
    prisma.$use(async ({model, action, args}) => {
      assert.equal(model, 'Purchase')
      assert.equal(action, 'findFirst')
      assert.deepEqual(args, {where, select})
      return null
    })
    try {
      assert.equal(
        await getSdk({ctx: {prisma}}).getOwnedCheckoutPurchase(
          'owner',
          reference,
        ),
        null,
      )
    } finally {
      await prisma.$disconnect()
    }
  })
}
