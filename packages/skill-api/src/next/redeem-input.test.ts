import {Readable} from 'node:stream'
import {getSdk, prisma} from '@skillrecordings/database'

jest.mock('@skillrecordings/database', () => ({
  getSdk: jest.fn(() => ({})),
  prisma: {purchase: {findFirst: jest.fn()}, $transaction: jest.fn()},
  Prisma: {join: jest.fn()},
}))
jest.mock('uuid', () => ({v4: () => 'purchase'}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../lib/sanity-client', () => ({}))
jest.mock('../core/services/aws', () => ({}))
jest.mock('../core/services/convertkit', () => ({}))
jest.mock('../server', () => ({sendServerEmail: jest.fn()}))
jest.mock('../client/get-decoded-token', () => ({
  getDecodedToken: async () => null,
}))

let SkillRecordings: typeof import('.').default
beforeAll(async () => {
  // Next's body parser expects this, and Jest's node environment has none.
  Object.assign(globalThis, {Headers: class {}})
  SkillRecordings = (await import('.')).default
})

const getCouponWithBulkPurchases = jest.fn()
const findOrCreateUser = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getSdk).mockReturnValue({
    getCouponWithBulkPurchases,
    findOrCreateUser,
  } as any)
  getCouponWithBulkPurchases.mockResolvedValue({
    id: 'code',
    maxUses: 5,
    usedCount: 0,
    percentageDiscount: {toNumber: () => 1},
    restrictedToProductId: 'course',
    bulkCouponPurchases: [],
  })
  findOrCreateUser.mockResolvedValue({user: {id: 'user'}})
  jest
    .mocked(prisma.$transaction)
    .mockResolvedValue({id: 'purchase', productId: 'course'})
})

/** Posts this body to the redeem address, as a browser would. */
const redeem = async (body: unknown, contentType = 'application/json') => {
  const text = contentType === 'application/json' ? JSON.stringify(body) : body
  const req = Object.assign(Readable.from([Buffer.from(String(text))]), {
    method: 'POST',
    headers: {'content-type': contentType},
    query: {skillRecordings: ['redeem', 'coupon']},
    cookies: {},
    socket: {},
  })
  const res = {
    status: jest.fn(),
    setHeader: jest.fn(),
    json: jest.fn(),
    end: jest.fn(),
  }
  await SkillRecordings({} as any)(req, res)
  return {status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0]}
}
const good = {
  email: 'a@example.test',
  couponId: 'code',
  productIds: ['course'],
  sendEmail: false,
}

const notText = [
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

const nothingHappened = () => {
  expect(getCouponWithBulkPurchases).not.toHaveBeenCalled()
  expect(findOrCreateUser).not.toHaveBeenCalled()
  expect(prisma.$transaction).not.toHaveBeenCalled()
}

it('redeems a code', async () => {
  const answer = await redeem(good)
  expect(answer.status).toBe(200)
  expect(answer.body.purchase.id).toBe('purchase')
  expect(getCouponWithBulkPurchases.mock.calls).toEqual([['code']])
  expect(findOrCreateUser.mock.calls).toEqual([['a@example.test']])
})

it('answers an unknown code', async () => {
  getCouponWithBulkPurchases.mockResolvedValue(null)
  expect(await redeem(good)).toEqual({
    status: 500,
    body: {error: true, message: 'coupon-is-invalid-code'},
  })
})

it.each(notText.map((couponId) => [couponId]))(
  'accepts only text as a code, not %j',
  async (couponId) => {
    expect(await redeem({...good, couponId})).toEqual({
      status: 500,
      body: {error: true, message: 'coupon-is-invalid-'},
    })
    nothingHappened()
  },
)

it.each(notText.map((email) => [email]))(
  'accepts only text as an email, not %j',
  async (email) => {
    expect((await redeem({...good, email})).status).toBe(500)
    nothingHappened()
  },
)

it.each([
  'email=a@example.test&couponId=a&couponId=b',
  'email=a@example.test&couponId[a]=x',
  'email=a@example.test',
])('reads the form %s the same way', async (form) => {
  const answer = await redeem(form, 'application/x-www-form-urlencoded')
  expect(answer.status).toBe(500)
  nothingHappened()
})

it.each([[undefined], [null], ['course'], [['other']], [{}], [[null, {}, 7]]])(
  'needs the product of the code, not %j',
  async (productIds) => {
    expect((await redeem({...good, productIds})).status).toBe(500)
    expect(findOrCreateUser).not.toHaveBeenCalled()
  },
)

it.each([null, 'text', 7, []])('refuses the body %j', async (body) => {
  expect((await redeem(body)).status).toBe(500)
  nothingHappened()
})
