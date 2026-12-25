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
  jest.mocked(prisma.$transaction).mockResolvedValue({
    id: 'purchase',
    productId: 'course',
    redeemedBulkCouponId: 'code',
  })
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
  expect(answer).toEqual({
    status: 200,
    body: {purchase: {id: 'purchase'}, redeemingForCurrentUser: false},
  })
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

it.each([
  ['a@example.test', 'a@example.test'],
  ['a+b@example.test', 'a+b@example.test'],
  // A plus sign can arrive as a space.
  ['a b@example.test', 'a+b@example.test'],
  ['a b c@example.test', 'a+b+c@example.test'],
  [' a@example.test ', 'a@example.test'],
  ['\ta@example.test\n', 'a@example.test'],
  ['First.Last@Example.TEST', 'First.Last@Example.TEST'],
  ["o'neil@example.test", "o'neil@example.test"],
  ['josé@example.test', 'josé@example.test'],
  ['a@münchen.example', 'a@münchen.example'],
  ['用户@例子.测试', '用户@例子.测试'],
  ['a@xn--mnchen-3ya.xn--p1ai', 'a@xn--mnchen-3ya.xn--p1ai'],
  ['a@example.photography', 'a@example.photography'],
  ['a@mail.team.example.co.uk', 'a@mail.team.example.co.uk'],
  ['a..b.@example.test', 'a..b.@example.test'],
  ['a/b=c#d_e-f@ex-ample.test', 'a/b=c#d_e-f@ex-ample.test'],
])('takes the address %j', async (email, saved) => {
  expect((await redeem({...good, email})).status).toBe(200)
  expect(findOrCreateUser.mock.calls).toEqual([[saved]])
})

it('takes a plus sign sent by a form', async () => {
  const answer = await redeem(
    'email=a+b@example.test&couponId=code&productIds=course&productIds=other',
    'application/x-www-form-urlencoded',
  )
  expect(answer.status).toBe(200)
  expect(findOrCreateUser.mock.calls).toEqual([['a+b@example.test']])
})

it.each([
  ' ',
  '\t',
  '+',
  'a',
  'a@',
  '@example.test',
  'a@example',
  'a@example.test,b@example.test',
  'a@example.test;b@example.test',
  'a@example.test b@example.test',
  'a@example.test\nb@example.test',
  'a\tb@example.test',
  'a@b@example.test',
  'a@exa mple.test',
  'A <a@example.test>',
  '"a"@example.test',
  'a\u0000@example.test',
  `${'a'.repeat(250)}@example.test`,
])('refuses the address %j before looking at the code', async (email) => {
  expect(await redeem({...good, email})).toEqual({
    status: 500,
    body: {error: true, message: `invaild-email-${email}`},
  })
  nothingHappened()
})
