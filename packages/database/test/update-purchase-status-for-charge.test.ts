import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import type {Prisma, PrismaClient} from '@prisma/client'
import {Inngest} from 'inngest'
import {defaultContext as stripeContext} from '@skillrecordings/stripe-sdk'
import {PURCHASE_STATUS_UPDATED_EVENT} from '@skillrecordings/inngest'
import {getSdk, MEGA_BUNDLE_2024_PRODUCT_ID} from '../src/prisma-api'

/** Refunds a charge with a team, a bundle and one person's purchase on it. */
async function refund(t: TestContext, refunded: boolean) {
  const rows = [
    {id: 'bundle', productId: MEGA_BUNDLE_2024_PRODUCT_ID, bulkCouponId: null},
    {id: 'bundle~child', productId: 'course', bulkCouponId: null},
    {id: 'person', productId: 'course', bulkCouponId: null},
    {id: 'team', productId: 'course', bulkCouponId: 'code'},
  ].map((row) => ({...row, status: 'Valid'}))
  const saveRefund = t.mock.fn(async (..._query: unknown[]) => 1)
  const prisma = {
    purchase: {
      findMany: async () =>
        structuredClone(rows.filter(({id}) => !id.includes('~'))),
      findUnique: async ({where}: {where: {id: string}}) =>
        rows.find(({id}) => id === where.id),
      updateMany: async ({where, data}: any) => {
        for (const row of rows)
          if (
            where.id?.in.includes(row.id) ||
            where.OR?.some(({id}: any) => row.id.startsWith(id.startsWith))
          )
            Object.assign(row, data)
      },
    },
    merchantCharge: {update: async () => ({})},
    $executeRaw: saveRefund,
    $transaction: async (writes: Promise<unknown>[]) => Promise.all(writes),
  } as unknown as PrismaClient
  t.mock.method(stripeContext.stripe.charges, 'retrieve', async () => ({
    amount: 1000,
    amount_refunded: refunded ? 1000 : 999,
    refunded,
    balance_transaction: {net: 900, fee: 100},
  }))
  const send = t.mock.method(Inngest.prototype, 'send', async () => ({ids: []}))
  const oldKey = process.env.INNGEST_EVENT_KEY
  process.env.INNGEST_EVENT_KEY = 'fixture-only'
  try {
    const sdk = getSdk({ctx: {prisma}})
    const result = await sdk.updatePurchaseStatusForCharge('ch', 'Refunded')
    assert.equal(result?.id, 'bundle')
    assert.deepEqual(saveRefund.mock.calls[0].arguments.slice(1), [
      refunded ? 1000 : 999,
      'ch',
    ])
    return {
      statuses: rows.map(({status}) => status),
      sent: send.mock.callCount(),
    }
  } finally {
    if (oldKey === undefined) delete process.env.INNGEST_EVENT_KEY
    else process.env.INNGEST_EVENT_KEY = oldKey
  }
}

test('a partial refund ends nothing and tells nobody', async (t) => {
  assert.deepEqual(await refund(t, false), {
    statuses: ['Valid', 'Valid', 'Valid', 'Valid'],
    sent: 0,
  })
})

test('a refund of the whole charge ends every purchase on it', async (t) => {
  assert.deepEqual(await refund(t, true), {
    statuses: ['Refunded', 'Refunded', 'Refunded', 'Refunded'],
    sent: 1,
  })
})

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
      const otherChargePurchase = {
        ...purchase,
        id: 'third-purchase',
        status: 'Valid',
        chargeId: 'ch_unrelated',
      }
      const refundedPurchase = {
        ...purchase,
        id: 'fourth-purchase',
        status: 'Refunded',
        chargeId,
      }
      const otherRows = scenario === 'shared charge' ? [refundedPurchase] : []
      const childParent =
        scenario === 'shared charge' ? secondPurchase : purchase
      const bundleChild = {
        ...purchase,
        id: `${childParent.id}~child`,
        status: 'Valid',
        chargeId: null,
      }
      let rows = [
        ...purchases.map((item) => ({...item, chargeId})),
        ...otherRows,
        otherChargePurchase,
        bundleChild,
      ]
      let committed = false
      const findMany = t.mock.fn(
        async ({where}: {where: {merchantCharge: {identifier: string}}}) =>
          rows.filter(
            (row) => row.chargeId === where.merchantCharge.identifier,
          ),
      )
      const expectedPurchase = {
        ...purchase,
        chargeId,
        status: scenario === 'terminal' ? purchase.status : status,
      }
      const findUnique = t.mock.fn(async ({where}: {where: {id: string}}) =>
        rows.find((row) => row.id === where.id),
      )
      const updateMany = t.mock.fn(
        async ({where, data}: Prisma.PurchaseUpdateManyArgs) => {
          const ids = where?.id
          const statuses = where?.status
          let count = 0
          rows = rows.map((row) => {
            const matchesId =
              typeof ids === 'object' &&
              Array.isArray(ids.in) &&
              ids.in.includes(row.id)
            const isChild = where?.OR?.some(
              ({id}) =>
                typeof id === 'object' &&
                typeof id.startsWith === 'string' &&
                row.id.startsWith(id.startsWith),
            )
            if (
              (!matchesId && !isChild) ||
              typeof statuses !== 'object' ||
              !Array.isArray(statuses.in) ||
              !statuses.in.includes(row.status) ||
              typeof data.status !== 'string'
            )
              return row
            count++
            return {...row, status: data.status}
          })
          return {count}
        },
      )
      const transaction = t.mock.fn(async (writes: Promise<unknown>[]) => {
        assert.equal(
          writes.length,
          {single: 4, bundle: 5, 'shared charge': 5, terminal: 5}[scenario],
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
        $executeRaw: async () => 1,
        $transaction: transaction,
      } as unknown as PrismaClient
      const stripe = t.mock.method(
        stripeContext.stripe.charges,
        'retrieve',
        async () => ({
          amount: 300,
          // A disputed charge hasn't been refunded.
          amount_refunded: status === 'Refunded' ? 300 : 0,
          refunded: status === 'Refunded',
          balance_transaction: {net: 270, fee: 30},
        }),
      )
      const shouldRetry = scenario === 'shared charge' && status === 'Disputed'
      let failNextPublication = shouldRetry
      const send = t.mock.method(Inngest.prototype, 'send', async () => {
        assert.equal(committed, true)
        if (failNextPublication) {
          failNextPublication = false
          throw new Error('fixture publication failed')
        }
        return {ids: ['fixture-event']}
      })
      const oldKey = process.env.INNGEST_EVENT_KEY
      process.env.INNGEST_EVENT_KEY = 'fixture-only'
      try {
        const applyStatus = () =>
          getSdk({ctx: {prisma}}).updatePurchaseStatusForCharge(
            chargeId,
            status,
          )
        if (shouldRetry) {
          await assert.rejects(applyStatus(), /fixture publication failed/)
          assert.equal(committed, true)
        } else {
          assert.deepEqual(await applyStatus(), expectedPurchase)
        }
        assert.deepEqual(findMany.mock.calls[0].arguments, [
          {
            where: {merchantCharge: {identifier: chargeId}},
            orderBy: {id: 'asc'},
          },
        ])
        assert.deepEqual(
          rows.find(({id}) => id === otherChargePurchase.id),
          otherChargePurchase,
        )
        assert.equal(
          rows.find(({id}) => id === bundleChild.id)?.status,
          scenario === 'single' ? 'Valid' : status,
        )
        if (scenario === 'shared charge') {
          assert.deepEqual(
            rows.find(({id}) => id === refundedPurchase.id),
            refundedPurchase,
          )
          assert.equal(
            rows.find(({id}) => id === secondPurchase.id)?.status,
            status,
          )
        }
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
          terminal: [[childrenOf(purchase.id)]],
        }
        assert.deepEqual(
          updateMany.mock.calls.map(({arguments: args}) => args),
          [
            [
              {
                where: {
                  id: {in: [...purchases, ...otherRows].map(({id}) => id)},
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
        if (shouldRetry) {
          const afterFirstDelivery = structuredClone(rows)
          const callIndex = updateMany.mock.calls.length
          committed = false
          assert.deepEqual(await applyStatus(), expectedPurchase)
          assert.deepEqual(rows, afterFirstDelivery)
          assert.deepEqual(
            await Promise.all(
              updateMany.mock.calls.slice(callIndex).map(({result}) => result),
            ),
            [{count: 0}, {count: 0}],
          )
          assert.equal(send.mock.callCount(), 2)
        }
      } finally {
        if (oldKey === undefined) delete process.env.INNGEST_EVENT_KEY
        else process.env.INNGEST_EVENT_KEY = oldKey
      }
    })
  }
}
