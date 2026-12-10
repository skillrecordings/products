import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {PrismaClient} from '@prisma/client'
import {Inngest} from 'inngest'
import {defaultContext as stripeContext} from '@skillrecordings/stripe-sdk'
import {PURCHASE_STATUS_UPDATED_EVENT} from '@skillrecordings/inngest'
import {getSdk, MEGA_BUNDLE_2024_PRODUCT_ID} from '../src/prisma-api'

for (const status of ['Refunded', 'Disputed'] as const) {
  for (const isBundle of [true, false]) {
    test(`persist ${status} for ${
      isBundle ? 'bundle and children' : 'single purchase'
    } before emitting`, async (t) => {
      const purchase = {
        id: 'fixture-purchase',
        productId: isBundle ? MEGA_BUNDLE_2024_PRODUCT_ID : 'single-product',
      }
      const chargeId = 'ch_fixture'
      let committed = false
      const findFirst = t.mock.fn(async () => purchase)
      const updatePurchase = t.mock.fn(async () => ({...purchase, status}))
      const updateChildren = t.mock.fn(async () => ({count: 2}))
      const transaction = t.mock.fn(async (writes: Promise<unknown>[]) => {
        assert.equal(writes.length, isBundle ? 3 : 2)
        const results = await Promise.all(writes)
        committed = true
        return results
      })
      // All database calls are fixture functions, including the transaction.
      const prisma = {
        purchase: {
          findFirst,
          update: updatePurchase,
          updateMany: updateChildren,
        },
        merchantCharge: {update: t.mock.fn(async () => ({}))},
        $transaction: transaction,
      } as unknown as PrismaClient
      const stripe = t.mock.method(
        stripeContext.stripe.charges,
        'retrieve',
        async () => ({
          amount: 300,
          amount_refunded: 300,
          balance_transaction: {net: 270, fee: 30},
        }),
      )
      const send = t.mock.method(Inngest.prototype, 'send', async () => {
        assert.equal(committed, true)
        return {ids: ['fixture-event']}
      })
      const oldKey = process.env.INNGEST_EVENT_KEY
      process.env.INNGEST_EVENT_KEY = 'fixture-only'
      try {
        assert.deepEqual(
          await getSdk({ctx: {prisma}}).updatePurchaseStatusForCharge(
            chargeId,
            status,
          ),
          {...purchase, status},
        )
        assert.deepEqual(stripe.mock.calls[0].arguments, [
          chargeId,
          {expand: ['balance_transaction']},
        ])
        assert.deepEqual(updatePurchase.mock.calls[0].arguments, [
          {where: {id: purchase.id}, data: {status}},
        ])
        if (isBundle) {
          assert.deepEqual(updateChildren.mock.calls[0].arguments, [
            {
              where: {
                id: {startsWith: `${purchase.id}~`},
                status: {in: ['Valid', 'Restricted']},
              },
              data: {status},
            },
          ])
        } else {
          assert.equal(updateChildren.mock.callCount(), 0)
        }
        assert.deepEqual(send.mock.calls[0].arguments, [
          {
            name: PURCHASE_STATUS_UPDATED_EVENT,
            data: {stripeChargeId: chargeId, status},
          },
        ])
      } finally {
        if (oldKey === undefined) delete process.env.INNGEST_EVENT_KEY
        else process.env.INNGEST_EVENT_KEY = oldKey
      }
    })
  }
}
