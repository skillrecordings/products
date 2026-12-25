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
async function lookup(
  run: (sdk: Sdk) => Promise<unknown>,
  row: object = {id: 'row'},
) {
  const asked: unknown[] = []
  const prisma = new PrismaClient({
    datasourceUrl: 'mysql://root@127.0.0.1:1/unused',
  })
  prisma.$use(async ({model, action, args}) => {
    asked.push([model, action, args.where])
    return action === 'findMany' ? [] : row
  })
  try {
    return {asked, answer: await run(getSdk({ctx: {prisma}}))}
  } finally {
    await prisma.$disconnect()
  }
}

const lookups: [string, (sdk: Sdk, id: any) => Promise<unknown>, unknown][] = [
  ['getPurchaseWithUser', (sdk, id) => sdk.getPurchaseWithUser(id), null],
  [
    'getCouponWithBulkPurchases',
    (sdk, id) => sdk.getCouponWithBulkPurchases(id),
    null,
  ],
  [
    'getPurchaseForStripeCharge',
    (sdk, id) => sdk.getPurchaseForStripeCharge(id),
    null,
  ],
  ['getMerchantProduct', (sdk, id) => sdk.getMerchantProduct(id), null],
  ['getPurchase', (sdk, id) => sdk.getPurchase({where: {id}}), null],
  ['getProduct', (sdk, id) => sdk.getProduct({where: {id}}), null],
  ['getCoupon', (sdk, id) => sdk.getCoupon({where: {id}}), null],
  [
    'getMerchantCoupon',
    (sdk, id) => sdk.getMerchantCoupon({where: {id}}),
    null,
  ],
  [
    'couponForIdOrCode by id',
    (sdk, couponId) => sdk.couponForIdOrCode({couponId}),
    null,
  ],
  [
    'couponForIdOrCode by code',
    (sdk, code) => sdk.couponForIdOrCode({code}),
    null,
  ],
  ['getPurchaseDetails', (sdk, id) => sdk.getPurchaseDetails(id, 'user'), {}],
  [
    'getPurchaseDetails, person',
    (sdk, id) => sdk.getPurchaseDetails('purchase', id),
    {},
  ],
  [
    'getOwnedCheckoutPurchase',
    (sdk, purchaseId) => sdk.getOwnedCheckoutPurchase('user', {purchaseId}),
    null,
  ],
  [
    'getOwnedCheckoutPurchase, session',
    (sdk, sessionId) => sdk.getOwnedCheckoutPurchase('user', {sessionId}),
    null,
  ],
  [
    'getOwnedCheckoutPurchase, person',
    (sdk, id) => sdk.getOwnedCheckoutPurchase(id, {purchaseId: 'purchase'}),
    null,
  ],
  [
    'getGuestCheckoutInvoice, charge',
    (sdk, id) => sdk.getGuestCheckoutInvoice(id, 'session'),
    null,
  ],
  [
    'getGuestCheckoutInvoice, session',
    (sdk, id) => sdk.getGuestCheckoutInvoice('charge', id),
    null,
  ],
  [
    'getLessonProgressForUser',
    (sdk, id) => sdk.getLessonProgressForUser(id),
    undefined,
  ],
  ['getPurchasesForUser', (sdk, id) => sdk.getPurchasesForUser(id), []],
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

const writes: [string, (sdk: Sdk, userId: any) => Promise<unknown>][] = [
  [
    'updatePurchaseStatusForCharge',
    (sdk, id) => sdk.updatePurchaseStatusForCharge(id, 'Valid'),
  ],
  [
    'completeLessonProgressForUser',
    (sdk, userId) =>
      sdk.completeLessonProgressForUser({userId, lessonId: 'lesson'}),
  ],
  [
    'toggleLessonProgressForUser',
    (sdk, userId) =>
      sdk.toggleLessonProgressForUser({userId, lessonId: 'lesson'}),
  ],
  [
    'clearLessonProgressForUser',
    (sdk, userId) => sdk.clearLessonProgressForUser({userId, lessons: []}),
  ],
  [
    'transferPurchasesToNewUser, from',
    (sdk, id) => sdk.transferPurchasesToNewUser({fromUserId: id, userId: 'b'}),
  ],
  [
    'transferPurchasesToNewUser, to',
    (sdk, id) => sdk.transferPurchasesToNewUser({fromUserId: 'a', userId: id}),
  ],
]

for (const [name, run] of writes) {
  for (const id of notText) {
    test(`${name} changes nothing for ${JSON.stringify(id)}`, async () => {
      const {asked} = await lookup((sdk) =>
        assert.rejects(run(sdk, id), /must be a text id/),
      )
      assert.deepEqual(asked, [])
    })
  }
}

test('one coupon search takes an id, a code or both', async () => {
  for (const [input, matches] of [
    [{couponId: 'id'}, [{id: 'id'}]],
    [{code: 'code'}, [{code: 'code'}]],
    [{couponId: 'id', code: 'code'}, [{id: 'id'}, {code: 'code'}]],
  ] as const) {
    const {asked} = await lookup((sdk) => sdk.couponForIdOrCode(input))
    assert.deepEqual(
      (asked as any)[0][2].OR.map(({OR}: any) => OR),
      [matches, matches],
    )
  }
})

test('a search that names no id still runs', async () => {
  const {asked} = await lookup((sdk) => sdk.getCoupon({where: {code: 'code'}}))
  assert.deepEqual(asked, [['Coupon', 'findFirst', {code: 'code'}]])
})

for (const [status, found] of [
  ['Valid', true],
  ['Restricted', true],
  ['Refunded', false],
  ['Disputed', false],
] as const)
  test(`getPurchaseWithUser on a ${status} purchase`, async () => {
    const row = {id: 'row', status}
    const {asked, answer} = await lookup(
      (sdk) => sdk.getPurchaseWithUser('row'),
      row,
    )
    assert.deepEqual(asked, [['Purchase', 'findUnique', {id: 'row'}]])
    assert.deepEqual(answer, found ? row : null)
  })

test('getPurchaseDetails shows a purchase to its owner only', async () => {
  const row = {id: 'row', userId: 'owner', status: 'Valid'}
  const details = (userId: string) =>
    lookup((sdk) => sdk.getPurchaseDetails('row', userId), row)
  assert.deepEqual(((await details('owner')).answer as any).purchase, {
    id: 'row',
    status: 'Valid',
  })
  assert.deepEqual((await details('stranger')).answer, {})
})
