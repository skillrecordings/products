import {getSdk, prisma} from '@skillrecordings/database'
import {
  getCalculatedPrice,
  getFixedDiscountForIndividualUpgrade,
} from '@skillrecordings/commerce-server'
import {getToken} from 'next-auth/jwt'
import {stripeCheckout} from './stripe-checkout'

jest.mock('@skillrecordings/database', () => ({
  getSdk: jest.fn(),
  prisma: {
    user: {findUnique: jest.fn()},
    purchase: {findFirst: jest.fn()},
    upgradableProducts: {findFirst: jest.fn()},
    product: {findFirst: jest.fn()},
  },
}))
jest.mock('@skillrecordings/commerce-server', () => ({
  ...jest.requireActual(
    '../../../../commerce-server/src/determine-coupon-to-apply',
  ),
  getCalculatedPrice: jest.fn(),
  getFixedDiscountForIndividualUpgrade: jest.fn(),
}))
jest.mock('@skillrecordings/stripe-sdk', () => ({
  defaultContext: {stripe: {}},
}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))

const createSession = jest.fn(async (_session: any) => ({
  url: 'https://stripe.test/pay',
}))
const createCoupon = jest.fn(async (_coupon: any) => ({id: 'coupon'}))
const stripe = {
  checkout: {sessions: {create: createSession}},
  coupons: {create: createCoupon, retrieve: async () => ({percent_off: 50})},
  promotionCodes: {create: async ({coupon}: any) => ({id: `code-${coupon}`})},
}
const getUpgradedPurchaseIds = jest.fn()
const getMerchantCoupon = jest.fn()
const old = {id: 'old-1', productId: 'product-1', status: 'Restricted'}
const db = prisma as any

const checkout = (query = {}) =>
  stripeCheckout({
    params: {
      req: {
        headers: {origin: 'https://site.test'},
        query: {
          productId: 'product-1',
          upgradeFromPurchaseId: old.id,
          errorRedirectUrl: 'https://site.test/error',
          ...query,
        },
      },
    } as any,
    options: {
      paymentOptions: {providers: {stripe: {paymentClient: stripe}}},
    } as any,
  })

const originalEnv = process.env
let log: jest.SpyInstance

beforeEach(() => {
  jest.clearAllMocks()
  process.env = {...originalEnv}
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL = 'team@site.test'
  process.env.NEXT_PUBLIC_SITE_TITLE = 'Test Site'
  log = jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.mocked(getToken).mockResolvedValue({sub: 'user-1'} as any)
  jest
    .mocked(getSdk)
    .mockReturnValue({getUpgradedPurchaseIds, getMerchantCoupon} as any)
  getMerchantCoupon.mockResolvedValue({identifier: 'half', type: 'special'})
  getUpgradedPurchaseIds.mockResolvedValue([])
  jest.mocked(getCalculatedPrice).mockReturnValue(100)
  jest.mocked(getFixedDiscountForIndividualUpgrade).mockResolvedValue(50)
  db.user.findUnique.mockResolvedValue({
    id: 'user-1',
    merchantCustomers: [{identifier: 'cus_1'}],
  })
  db.purchase.findFirst.mockImplementation(async ({where}: any) =>
    where.id ? old : null,
  )
  db.upgradableProducts.findFirst.mockResolvedValue(null)
  db.product.findFirst.mockResolvedValue({
    id: 'product-1',
    name: 'Product',
    prices: [{unitAmount: {toNumber: () => 150}}],
    merchantProducts: [
      {identifier: 'prod_1', merchantPrices: [{identifier: 'price_1'}]},
    ],
  })
})

afterEach(() => {
  process.env = originalEnv
  log.mockRestore()
})

it('starts a first upgrade, tied to the old purchase', async () => {
  await expect(checkout()).resolves.toEqual({
    redirect: 'https://stripe.test/pay',
    status: 303,
  })
  expect(getUpgradedPurchaseIds).toHaveBeenCalledWith([old.id])
  expect(createSession.mock.calls[0][0].metadata).toMatchObject({
    upgradedFromPurchaseId: old.id,
  })
})

it.each([
  [{quantity: '2'}],
  [{quantity: '5'}],
  [{quantity: '3', bulk: 'true'}],
  [{quantity: '1', bulk: 'true'}],
])('leaves the old purchase out of an order for a team: %j', async (team) => {
  // Neither can be a reason to turn a team away.
  getUpgradedPurchaseIds.mockResolvedValue([old.id])
  db.purchase.findFirst.mockRejectedValue(new Error('not needed'))

  for (const [query, discounts] of [
    [{}, []],
    [{couponId: 'half'}, [{promotion_code: 'code-half'}]],
  ]) {
    createSession.mockClear()
    await expect(checkout({...team, ...query})).resolves.toEqual({
      redirect: 'https://stripe.test/pay',
      status: 303,
    })
    const session = createSession.mock.calls[0][0]
    expect(session.discounts).toEqual(discounts)
    expect(session.line_items[0].quantity).toBe(Number(team.quantity))
    expect(session.success_url).toContain('/thanks/purchase?')
    expect(session.metadata.bulk).toBe('true')
    for (const metadata of [
      session.metadata,
      session.payment_intent_data.metadata,
    ]) {
      expect(metadata).not.toHaveProperty('upgradedFromPurchaseId')
      expect(metadata).not.toHaveProperty('upgradeFromPurchaseId')
    }
  }
  expect(createCoupon).not.toHaveBeenCalled()
})

it('adds a seat for someone who has a team, at the price of a seat', async () => {
  db.purchase.findFirst.mockImplementation(async ({where}: any) =>
    where.id ? old : {id: 'team-seats'},
  )
  await expect(checkout({quantity: '1'})).resolves.toMatchObject({status: 303})
  expect(db.purchase.findFirst.mock.calls).toEqual([
    [
      {
        where: {
          userId: 'user-1',
          productId: 'product-1',
          bulkCouponId: {not: null},
          status: {in: ['Valid', 'Refunded', 'Restricted']},
        },
        select: {id: true},
      },
    ],
  ])
  const session = createSession.mock.calls[0][0]
  expect(session.discounts).toEqual([])
  expect(session.metadata).not.toHaveProperty('upgradedFromPurchaseId')
})

it.each([
  [{quantity: '1'}, true],
  [{quantity: '1', bulk: 'false'}, true],
  [{quantity: '1', bulk: 'true'}, false],
  [{quantity: '2'}, false],
])('gives a regional price for %j: %s', async (order, isRegional) => {
  getMerchantCoupon.mockResolvedValue({identifier: 'region', type: 'ppp'})
  await checkout({
    ...order,
    couponId: 'region',
    upgradeFromPurchaseId: undefined,
  })
  const session = createSession.mock.calls[0][0]
  expect(session.discounts).toEqual(
    isRegional ? [{promotion_code: 'code-region'}] : [],
  )
  expect(session.metadata.appliedPPPStripeCouponId).toBe(
    isRegional ? 'region' : undefined,
  )
})

it('reads the purchase to upgrade as the buyer, whatever the link leaves out', async () => {
  for (const [query, buyer] of [
    [{}, 'user-1'],
    [{userId: 'user-1'}, 'user-1'],
  ] as const) {
    createSession.mockClear()
    await checkout(query)
    expect(db.purchase.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({id: old.id, userId: buyer}),
      }),
    )
    expect(getFixedDiscountForIndividualUpgrade).toHaveBeenLastCalledWith(
      expect.objectContaining({userId: buyer}),
    )
    expect(createSession.mock.calls[0][0].discounts).toEqual([
      {coupon: 'coupon'},
    ])
  }
})

it('sells at the usual price when the buyer has nothing to upgrade', async () => {
  db.purchase.findFirst.mockImplementation(async ({where}: any) =>
    where.id && where.userId !== 'user-1' ? old : null,
  )
  for (const token of [{sub: 'user-1'}, null]) {
    jest.mocked(getToken).mockResolvedValue(token as any)
    createSession.mockClear()
    await expect(checkout()).resolves.toMatchObject({status: 303})
    const session = createSession.mock.calls[0][0]
    expect(session.discounts).toEqual([])
    expect(session.success_url).toContain('/thanks/purchase?')
    expect(session.metadata).not.toHaveProperty('upgradeFromPurchaseId')
    expect(session.metadata).not.toHaveProperty('upgradedFromPurchaseId')
  }
  expect(getUpgradedPurchaseIds).not.toHaveBeenCalled()
})

it('lifts a region limit without a regional price', async () => {
  getMerchantCoupon.mockResolvedValue({identifier: 'region', type: 'ppp'})
  await checkout({quantity: '1', couponId: 'region'})
  expect(getCalculatedPrice).toHaveBeenCalledWith({
    unitPrice: 150,
    percentOfDiscount: 0,
    quantity: 1,
    fixedDiscount: 50,
  })
  expect(getFixedDiscountForIndividualUpgrade).toHaveBeenCalledWith(
    expect.objectContaining({purchaseWillBeRestricted: false}),
  )
  const {discounts, metadata} = createSession.mock.calls[0][0]
  expect(discounts).toEqual([{coupon: 'coupon'}])
  expect(createCoupon.mock.calls[0][0]).toMatchObject({name: 'Unrestricted'})
  expect(metadata.upgradedFromPurchaseId).toBe(old.id)
  // or the new purchase would be limited too
  expect(metadata).not.toHaveProperty('appliedPPPStripeCouponId')
})

it('keeps the regional price for an upgrade to another product', async () => {
  getMerchantCoupon.mockResolvedValue({identifier: 'region', type: 'ppp'})
  db.upgradableProducts.findFirst.mockResolvedValue({})
  db.purchase.findFirst.mockImplementation(async ({where}: any) =>
    where.id ? {...old, productId: 'part', product: {name: 'Part'}} : null,
  )
  await checkout({quantity: '1', couponId: 'region'})
  expect(getCalculatedPrice).toHaveBeenCalledWith(
    expect.objectContaining({percentOfDiscount: 0.5}),
  )
  expect(createSession.mock.calls[0][0].metadata).toMatchObject({
    appliedPPPStripeCouponId: 'region',
  })
})

it('gives a sale price on an upgrade with no credit', async () => {
  jest.mocked(getFixedDiscountForIndividualUpgrade).mockResolvedValue(0)
  jest.mocked(getCalculatedPrice).mockReturnValue(75)
  await checkout({quantity: '1', couponId: 'half'})
  expect(getCalculatedPrice).toHaveBeenCalledWith(
    expect.objectContaining({percentOfDiscount: 0.5}),
  )
  expect(createCoupon.mock.calls[0][0]).toMatchObject({amount_off: 7500})

  createSession.mockClear()
  jest.mocked(getCalculatedPrice).mockReturnValue(150)
  await checkout({quantity: '1'})
  expect(createSession.mock.calls[0][0].discounts).toEqual([])
})

it('still upgrades one product to another at one seat', async () => {
  db.purchase.findFirst.mockImplementation(async ({where}: any) =>
    where.id
      ? {...old, productId: 'part', status: 'Valid', product: {name: 'Part'}}
      : null,
  )
  db.upgradableProducts.findFirst.mockResolvedValue({})
  await checkout({quantity: '1', bulk: 'false'})
  const session = createSession.mock.calls[0][0]
  expect(session.discounts).toEqual([{coupon: 'coupon'}])
  expect(createCoupon.mock.calls[0][0]).toMatchObject({
    amount_off: 5000,
    name: 'Upgrade from Part',
  })
  expect(session.success_url).toContain('/welcome?')
  expect(session.metadata).toMatchObject({
    bulk: 'false',
    upgradeFromPurchaseId: old.id,
    upgradedFromPurchaseId: old.id,
  })
})

it('starts no second upgrade, and says how to get one', async () => {
  getUpgradedPurchaseIds.mockResolvedValue([old.id])
  const {status, body, redirect} = await checkout()
  expect([status, redirect]).toEqual([409, undefined])
  expect(body).toContain("You haven't been charged.")
  expect(body).toContain('href="mailto:team@site.test"')
  expect(createSession).not.toHaveBeenCalled()
})

it('gives no address on a site that has none', async () => {
  delete process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  getUpgradedPurchaseIds.mockResolvedValue([old.id])
  const {body} = await checkout()
  expect(body).toContain('reply to any email you have had from us')
  expect(body).not.toMatch(/mailto|undefined/)
})

it.each([
  ['a signed-out buyer', null, 'Restricted', {}],
  ['someone buying seats', {sub: 'user-1'}, 'Valid', {quantity: 5}],
])(
  'never turns away %s, whose purchase is no upgrade',
  async (_name, token, status, query) => {
    jest.mocked(getToken).mockResolvedValue(token as any)
    db.purchase.findFirst.mockImplementation(async ({where}: any) =>
      where.id ? {...old, status} : null,
    )
    getUpgradedPurchaseIds.mockResolvedValue([old.id])
    await expect(checkout(query)).resolves.toMatchObject({status: 303})
    expect(createSession.mock.calls[0][0].metadata).not.toHaveProperty(
      'upgradedFromPurchaseId',
    )
  },
)

it.each([
  ['the check', getUpgradedPurchaseIds],
  ['an earlier purchase', db.purchase.findFirst],
  ['the buyer', db.user.findUnique],
])('starts no upgrade when %s cannot be read', async (_name, read) => {
  read.mockRejectedValueOnce(new Error('private database error'))
  const {status, body, redirect} = await checkout()
  expect([status, redirect]).toEqual([503, undefined])
  expect(body).toContain("You haven't been charged.")
  expect(body).not.toContain('private')
  expect(createSession).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalledTimes(1)
})

it('says nothing about an upgrade when a team order fails', async () => {
  db.user.findUnique.mockRejectedValue(new Error('down'))
  for (const team of [{quantity: '3'}, {quantity: '1', bulk: 'true'}]) {
    await expect(checkout(team)).resolves.toEqual({
      redirect: 'https://site.test/error',
      status: 303,
    })
  }
  expect(log).not.toHaveBeenCalled()
})

it('leaves an ordinary purchase alone', async () => {
  db.purchase.findFirst.mockRejectedValue(new Error('not needed'))
  getUpgradedPurchaseIds.mockRejectedValue(new Error('not needed'))
  await expect(
    checkout({upgradeFromPurchaseId: undefined}),
  ).resolves.toMatchObject({status: 303})
  expect(createSession.mock.calls[0][0].metadata).not.toHaveProperty(
    'upgradedFromPurchaseId',
  )
})

it('answers a failed ordinary checkout as before', async () => {
  db.user.findUnique.mockRejectedValue(new Error('down'))
  const ordinary = {upgradeFromPurchaseId: undefined}
  await expect(checkout(ordinary)).resolves.toEqual({
    redirect: 'https://site.test/error',
    status: 303,
  })
  await expect(
    checkout({...ordinary, errorRedirectUrl: undefined}),
  ).resolves.toEqual({status: 500, body: {error: true, message: 'down'}})
})

it('keeps the error page for a failure after the check', async () => {
  createSession.mockRejectedValueOnce(new Error('Stripe is down'))
  await expect(checkout()).resolves.toEqual({
    redirect: 'https://site.test/error',
    status: 303,
  })
})

it.each([[undefined], [''], [['a', 'b']], [{}], [{a: 'x'}]])(
  'starts nothing without one product id: %j',
  async (productId) => {
    await expect(checkout({productId})).resolves.toEqual({
      redirect: 'https://site.test/error',
      status: 303,
    })
    expect(db.purchase.findFirst).not.toHaveBeenCalled()
    expect(db.upgradableProducts.findFirst).not.toHaveBeenCalled()
    expect(db.product.findFirst).not.toHaveBeenCalled()
    expect(createSession).not.toHaveBeenCalled()
  },
)
