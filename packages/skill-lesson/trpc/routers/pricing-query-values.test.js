jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../../lib/products', () => ({
  getActiveProducts: async () => ({products: [{productId: 'site'}]}),
}))
// The real lookup, which the page and the browser share.
jest.mock('@skillrecordings/commerce-server', () => ({
  ...jest.requireActual('../../../commerce-server/src/first-query-value'),
  ...jest.requireActual('../../../commerce-server/src/props-for-commerce'),
}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const {getSdk} = require('@skillrecordings/database')
const {getToken} = require('next-auth/jwt')
const {pricing} = require('./pricing')

const getCoupon = jest.fn()
const percentageDiscount = {toNumber: () => 0.2}
const owned = {id: 'purchase', productId: 'course', status: 'Valid'}
const ask = (input) => pricing.createCaller({req: {}}).propsForCommerce(input)

beforeEach(() => {
  getToken.mockResolvedValue({sub: 'owner'})
  getSdk.mockReturnValue({
    getCoupon,
    getPurchasesForUser: async () => [owned],
  })
  getCoupon.mockReset().mockImplementation(async ({where}) => ({
    id: where.OR[0].id,
    maxUses: -1,
    usedCount: 0,
    expires: null,
    percentageDiscount,
  }))
})

it.each([
  ['code', {code: ['a', 'b']}, {code: 'a'}],
  ['coupon', {coupon: ['a', 'b']}, {coupon: 'a'}],
  ['product', {productId: ['course', 'b']}, {productId: 'course'}],
  ['allowPurchase', {allowPurchase: ['true', 'b']}, {allowPurchase: 'true'}],
])('answers a repeated %s like its first value', async (_name, two, one) => {
  const answer = await ask(two)
  expect(answer).toEqual(await ask(one))
  expect(answer.purchases).toMatchObject([owned])
})

it('finds the coupon of a repeated code', async () => {
  await expect(
    ask({code: ['a', 'b'], productId: 'course'}),
  ).resolves.toMatchObject({
    couponIdFromCoupon: 'a',
    couponFromCode: {id: 'a', isValid: true},
    products: [{productId: 'course'}],
  })
  expect(getCoupon).toHaveBeenCalledTimes(1)
})

it.each([
  ['nothing', {}],
  ['an empty code', {code: ''}],
  ['no value', {code: undefined, coupon: undefined}],
])('looks up no coupon for %s', async (_name, input) => {
  const answer = await ask(input)
  expect(answer).not.toHaveProperty('couponIdFromCoupon')
  expect(answer.products).toEqual([{productId: 'site'}])
  expect(getCoupon).not.toHaveBeenCalled()
})

it.each([[{code: 1}], [{code: [1]}], [{code: {id: 'a'}}]])(
  'still refuses %j',
  async (input) => {
    await expect(ask(input)).rejects.toMatchObject({code: 'BAD_REQUEST'})
    expect(getCoupon).not.toHaveBeenCalled()
  },
)
