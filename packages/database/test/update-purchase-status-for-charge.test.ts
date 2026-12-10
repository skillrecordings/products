import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {PrismaClient} from '@prisma/client'
import {Inngest} from 'inngest'
import {defaultContext as stripeContext} from '@skillrecordings/stripe-sdk'
import {PURCHASE_STATUS_UPDATED_EVENT} from '@skillrecordings/inngest'
import {getSdk, MEGA_BUNDLE_2024_PRODUCT_ID} from '../src/prisma-api'

for (const status of ['Refunded', 'Disputed'] as const) {
  for (const scenario of [
    'single',
    'bundle',
    'shared charge',
    'terminal',
  ] as const) {
    test(`persist ${status} for ${scenario} before emitting`, async (t) => {
      const purchase = {
        id: 'first-purchase',
        userId: 'first-user',
        productId:
          scenario === 'bundle' || scenario === 'terminal'
            ? MEGA_BUNDLE_2024_PRODUCT_ID
            : 'single-product',
        status:
          scenario === 'terminal'
            ? status === 'Disputed'
              ? 'Refunded'
              : 'Disputed'
            : 'Valid',
      }
      const secondPurchase = {
        id: 'second-purchase',
        userId: 'second-user',
        productId: MEGA_BUNDLE_2024_PRODUCT_ID,
        status: 'Restricted',
      }
      const purchases =
        scenario === 'shared charge' ? [purchase, secondPurchase] : [purchase]
      const chargeId = 'ch_fixture'
      let committed = false
      const findMany = t.mock.fn(async () => purchases)
      const expectedPurchase =
        scenario === 'terminal' ? purchase : {...purchase, status}
      const findUnique = t.mock.fn(async () => expectedPurchase)
      const updateMany = t.mock.fn(async () => ({
        count: scenario === 'terminal' ? 0 : 1,
      }))
      const transaction = t.mock.fn(async (writes: Promise<unknown>[]) => {
        assert.equal(
          writes.length,
          {single: 3, bundle: 4, 'shared charge': 4, terminal: 3}[scenario],
        )
        const results = await Promise.all(writes)
        committed = true
        return results
      })
      // All database calls are fixture functions, including the transaction.
      const prisma = {
        purchase: {
          findMany,
          findUnique,
          updateMany,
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
          expectedPurchase,
        )
        assert.deepEqual(stripe.mock.calls[0].arguments, [
          chargeId,
          {expand: ['balance_transaction']},
        ])
        assert.deepEqual(findUnique.mock.calls[0].arguments, [
          {where: {id: purchase.id}},
        ])
        const childrenOf = (id: string) => ({
          where: {
            OR: [{id: {startsWith: `${id}~`}}],
            status: {in: ['Valid', 'Restricted']},
          },
          data: {status},
        })
        const expectedChildUpdates = {
          single: [],
          bundle: [[childrenOf(purchase.id)]],
          'shared charge': [[childrenOf(secondPurchase.id)]],
          terminal: [],
        }
        assert.deepEqual(
          updateMany.mock.calls.map(({arguments: args}) => args),
          [
            [
              {
                where: {
                  id: {in: purchases.map(({id}) => id)},
                  status: {in: ['Valid', 'Restricted']},
                },
                data: {status},
              },
            ],
            ...expectedChildUpdates[scenario],
          ],
        )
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
