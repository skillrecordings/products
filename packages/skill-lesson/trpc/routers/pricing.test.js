jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../../lib/products', () => ({getAllProducts: jest.fn()}))
jest.mock('@skillrecordings/commerce-server', () => ({
  ...jest.requireActual('../../../commerce-server/src/get-valid-purchases'),
  formatPricesForProduct: jest.fn(),
  getActiveMerchantCoupon: jest.fn(),
}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const {getSdk} = require('@skillrecordings/database')
const {getToken} = require('next-auth/jwt')
const {
  formatPricesForProduct,
  getActiveMerchantCoupon,
} = require('@skillrecordings/commerce-server')
const {signSubscriberCookie} = require('@skillrecordings/convertkit-sdk')
const {getAllProducts} = require('../../lib/products')
const {pricing} = require('./pricing')

const secret = 'synthetic-pricing-cookie-secret'
const originalSecret = process.env.NEXTAUTH_SECRET
const signed = signSubscriberCookie(secret)
const rawId = {ck_subscriber_id: '42'}
const variants = [
  ['no', {}],
  [
    'unsigned',
    {
      ...rawId,
      ck_subscriber: JSON.stringify({
        id: 42,
        email_address: 'other@example.test',
      }),
    },
  ],
  [
    'invalidly signed',
    {
      ...rawId,
      ck_subscriber: signSubscriberCookie('different-synthetic-secret'),
    },
  ],
  ['validly signed', {...rawId, ck_subscriber: signed}],
]
const productId = 'synthetic-product'
const sessionUserId = 'session-owner'
const ownPurchase = {id: 'session-purchase', productId, status: 'Restricted'}
const coupon = {id: 'synthetic-coupon', product: {id: productId}}
const getPurchasesForUser = jest.fn()
const availableUpgradesForProduct = jest.fn()
const getDefaultCoupon = jest.fn()
const getUpgradedPurchaseIds = jest.fn()

beforeEach(() => {
  jest.resetAllMocks()
  process.env.NEXTAUTH_SECRET = secret
  getSdk.mockReturnValue({
    getPurchasesForUser,
    availableUpgradesForProduct,
    getDefaultCoupon,
    getUpgradedPurchaseIds,
  })
  getPurchasesForUser.mockImplementation(async (userId) => {
    if (userId === undefined) return []
    if (userId === sessionUserId) return [ownPurchase]
    throw new Error('Pricing selected a user not present in the session')
  })
  availableUpgradesForProduct.mockResolvedValue([])
  getUpgradedPurchaseIds.mockResolvedValue([])
  getDefaultCoupon.mockResolvedValue({defaultCoupon: coupon})
  getAllProducts.mockResolvedValue([{productId}])
  getActiveMerchantCoupon.mockResolvedValue({})
  formatPricesForProduct.mockReturnValue({price: 100})
})

afterEach(() => {
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
})

describe.each(variants)(
  'pricing with %s subscriber state',
  (_kind, cookies) => {
    const req = {headers: {}, cookies}

    it('uses session purchases in formatted pricing and default coupon eligibility', async () => {
      getToken.mockResolvedValue({sub: sessionUserId})
      const caller = pricing.createCaller({req})
      await expect(caller.formatted({productId, quantity: 1})).resolves.toEqual(
        {price: 100},
      )
      expect(availableUpgradesForProduct).toHaveBeenCalledWith(
        [ownPurchase],
        productId,
      )
      expect(formatPricesForProduct).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: sessionUserId,
          upgradeFromPurchaseId: ownPurchase.id,
        }),
      )
      await expect(caller.defaultCoupon()).resolves.toBeNull()
      expect(getPurchasesForUser.mock.calls).toEqual([
        [sessionUserId],
        [sessionUserId],
      ])
    })

    it('does not infer a purchase owner or upgrade without a session', async () => {
      getToken.mockResolvedValue(null)
      const caller = pricing.createCaller({req})
      await expect(caller.formatted({productId, quantity: 1})).resolves.toEqual(
        {price: 100},
      )
      expect(availableUpgradesForProduct).toHaveBeenCalledWith([], productId)
      const [args] = formatPricesForProduct.mock.calls[0]
      expect(args.userId).toBeUndefined()
      expect(args).not.toHaveProperty('upgradeFromPurchaseId')
      await expect(caller.defaultCoupon()).resolves.toEqual(coupon)
      expect(getPurchasesForUser.mock.calls).toEqual([[undefined], [undefined]])
    })
  },
)

it.each([
  ['the only copy, already lifted', ['a'], ['a'], undefined],
  ['two copies, one already lifted', ['a', 'b'], ['a'], 'b'],
  ['a copy never lifted', ['a'], [], 'a'],
])('offers a lift only where checkout allows it: %s', async (...row) => {
  const [, owned, lifted, offered] = row
  getToken.mockResolvedValue({sub: sessionUserId})
  getPurchasesForUser.mockResolvedValue(
    owned.map((id) => ({...ownPurchase, id})),
  )
  getUpgradedPurchaseIds.mockResolvedValue(lifted)
  await pricing
    .createCaller({req: {headers: {}, cookies: {}}})
    .formatted({productId, quantity: 1})
  expect(getUpgradedPurchaseIds).toHaveBeenCalledWith(owned)
  expect(formatPricesForProduct.mock.calls[0][0].upgradeFromPurchaseId).toBe(
    offered,
  )
})
