import {getSdk, prisma} from '@skillrecordings/database'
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
  getCalculatedPrice: () => 100,
  getFixedDiscountForIndividualUpgrade: async () => 50,
}))
jest.mock('@skillrecordings/stripe-sdk', () => ({
  defaultContext: {stripe: {}},
}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))

const createSession = jest.fn(async (_session: any) => ({
  url: 'https://stripe.test/pay',
}))
const stripe = {
  checkout: {sessions: {create: createSession}},
  coupons: {create: async () => ({id: 'coupon'})},
}
const getUpgradedPurchaseIds = jest.fn()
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
  jest.mocked(getSdk).mockReturnValue({getUpgradedPurchaseIds} as any)
  getUpgradedPurchaseIds.mockResolvedValue([])
  db.user.findUnique.mockResolvedValue({
    id: 'user-1',
    merchantCustomers: [{identifier: 'cus_1'}],
  })
  db.purchase.findFirst.mockResolvedValue(old)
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
    db.purchase.findFirst.mockResolvedValue({...old, status})
    getUpgradedPurchaseIds.mockResolvedValue([old.id])
    await expect(checkout(query)).resolves.toMatchObject({status: 303})
    expect(createSession.mock.calls[0][0].metadata).not.toHaveProperty(
      'upgradedFromPurchaseId',
    )
  },
)

it.each([
  ['the check', getUpgradedPurchaseIds],
  ['the old purchase', db.purchase.findFirst],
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
