jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../../lib/products', () => ({}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})
jest.mock('@skillrecordings/database', () => {
  const database = jest.requireActual('@skillrecordings/database')
  const defaultContext = database.createMockContext()
  return {
    ...database,
    defaultContext,
    getSdk: ({ctx = defaultContext} = {}) => database.getSdk({ctx}),
  }
})
jest.mock('@skillrecordings/commerce-server', () => ({
  ...jest.requireActual('../../../commerce-server/src/get-valid-purchases'),
  ...jest.requireActual(
    '../../../commerce-server/src/get-active-merchant-coupon',
  ),
  ...jest.requireActual(
    '../../../commerce-server/src/format-prices-for-product',
  ),
  ...jest.requireActual(
    '../../../commerce-server/src/determine-coupon-to-apply',
  ),
}))

const {
  defaultContext: {prisma},
  Prisma,
} = require('@skillrecordings/database')
const {getToken} = require('next-auth/jwt')
const {pricing} = require('./pricing')
const sessionUserId = 'synthetic-session-user'
const productId = 'fixture-product'
const owned = {
  id: 'owned-upgrade',
  userId: sessionUserId,
  productId,
  status: 'Restricted',
  totalAmount: new Prisma.Decimal(25),
  upgradedFromId: 'foreign-prior-purchase',
}
const foreign = {
  ...owned,
  id: 'foreign-prior-purchase',
  userId: 'synthetic-other-user',
  totalAmount: new Prisma.Decimal(60),
  upgradedFromId: null,
}
const rows = [owned, foreign]
const caller = () =>
  pricing.createCaller({
    req: {headers: {'x-vercel-ip-country': 'US'}, cookies: {}},
  })
const quote = (upgradeFromPurchaseId) =>
  caller().formatted({productId, quantity: 1, upgradeFromPurchaseId})

beforeEach(() => {
  jest.resetAllMocks()
  getToken.mockResolvedValue({sub: sessionUserId})
  prisma.purchase.findMany.mockImplementation(async ({where}) =>
    rows.filter(
      (row) =>
        row.userId === where.userId && where.status.in.includes(row.status),
    ),
  )
  prisma.purchase.findFirst.mockImplementation(
    async ({where}) =>
      rows.find(
        (row) =>
          row.id === where.id &&
          (where.userId === undefined || row.userId === where.userId),
      ) ?? null,
  )
  prisma.product.findFirst.mockResolvedValue({
    id: productId,
    productType: 'self-paced',
  })
  prisma.price.findFirst.mockResolvedValue({
    unitAmount: new Prisma.Decimal(100),
  })
  prisma.coupon.findFirst.mockResolvedValue(null)
  prisma.merchantCoupon.findMany.mockResolvedValue([])
  prisma.upgradableProducts.findMany.mockResolvedValue([])
})

it.each([foreign.id, 'nonexistent-purchase'])(
  'returns the same ordinary quote for unowned selection %s',
  async (id) => {
    const result = await quote(id)
    expect(result).toMatchObject({
      calculatedPrice: 100,
      fixedDiscountForUpgrade: 0,
    })
    for (const key of [
      'upgradeFromPurchaseId',
      'upgradeFromPurchase',
      'upgradedProduct',
    ]) {
      expect(result).not.toHaveProperty(key)
    }
    expect(prisma.purchase.findFirst).not.toHaveBeenCalled()
  },
)

it('quotes an owned upgrade, and never counts a prior row belonging to someone else', async () => {
  await expect(quote(owned.id)).resolves.toMatchObject({
    calculatedPrice: 75,
    fixedDiscountForUpgrade: 25,
    upgradeFromPurchaseId: owned.id,
    upgradeFromPurchase: {id: owned.id},
  })
  expect(
    prisma.purchase.findFirst.mock.calls.map(([args]) => args.where),
  ).toEqual([
    {
      id: owned.id,
      userId: sessionUserId,
      status: {in: ['Valid', 'Restricted']},
    },
    {id: foreign.id, userId: sessionUserId},
  ])
})

it('quotes a seat for a team without the credit for an owned upgrade', async () => {
  const seat = {productId, quantity: 1, upgradeFromPurchaseId: owned.id}
  await expect(
    caller().formatted({...seat, bulk: true}),
  ).resolves.toMatchObject({
    calculatedPrice: 100,
    fixedDiscountForUpgrade: 0,
    bulk: true,
    upgradeFromPurchaseId: owned.id,
  })
  await expect(
    caller().formatted({...seat, bulk: false}),
  ).resolves.toMatchObject({calculatedPrice: 75, bulk: false})
})

it('a regional price asked for again does not hide the sale', async () => {
  const coupons = {
    region: {id: 'region', type: 'ppp', off: 0.75},
    sale: {id: 'sale', type: 'special', off: 0.1},
  }
  for (const coupon of Object.values(coupons)) {
    coupon.status = 1
    coupon.percentageDiscount = new Prisma.Decimal(coupon.off)
  }
  prisma.merchantCoupon.findFirst.mockImplementation(
    async ({where}) => coupons[where.id] ?? null,
  )
  prisma.coupon.findFirst.mockImplementation(async ({where}) =>
    where.default
      ? {
          id: 'site-sale',
          default: true,
          status: 1,
          expires: new Date(Date.now() + 100000),
          merchantCouponId: 'sale',
          merchantCoupon: coupons.sale,
          percentageDiscount: coupons.sale.percentageDiscount,
          restrictedToProductId: productId,
        }
      : null,
  )
  const quoted = (type) =>
    pricing
      .createCaller({
        req: {headers: {'x-vercel-ip-country': 'IN'}, cookies: {}},
      })
      .formatted({productId, quantity: 1, ...(type && {merchantCoupon: type})})
  const sale = {
    calculatedPrice: 67.5,
    appliedMerchantCoupon: {id: 'sale'},
    availableCoupons: [],
  }
  await expect(quoted()).resolves.toMatchObject(sale)
  await expect(quoted({id: 'region', type: 'ppp'})).resolves.toMatchObject(sale)
})

it('rechecks ownership in the formatter if an earlier session read is stale', async () => {
  prisma.purchase.findMany.mockResolvedValueOnce([
    {...foreign, userId: sessionUserId},
  ])
  const result = await quote(foreign.id)
  expect(result).toMatchObject({
    calculatedPrice: 100,
    fixedDiscountForUpgrade: 0,
  })
  expect(result).not.toHaveProperty('upgradeFromPurchase')
  expect(prisma.purchase.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        id: foreign.id,
        userId: sessionUserId,
        status: {in: ['Valid', 'Restricted']},
      },
    }),
  )
})

it('does not resolve an upgrade when there is no verified owner', async () => {
  getToken.mockResolvedValue(null)
  const result = await quote(owned.id)
  expect(result).toMatchObject({
    calculatedPrice: 100,
    fixedDiscountForUpgrade: 0,
  })
  expect(result).not.toHaveProperty('upgradeFromPurchase')
  expect(prisma.purchase.findFirst).not.toHaveBeenCalled()
  expect(prisma.purchase.findMany).not.toHaveBeenCalled()
})
