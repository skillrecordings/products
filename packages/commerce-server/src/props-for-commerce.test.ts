import {getSdk} from '@skillrecordings/database'
import {propsForCommerce} from './props-for-commerce'

jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))

const getCoupon = jest.fn()
beforeEach(() => {
  getCoupon.mockReset().mockResolvedValue(null)
  jest
    .mocked(getSdk)
    .mockReturnValue({getCoupon} as unknown as ReturnType<typeof getSdk>)
})

const props = async (query: Record<string, string | string[]>) =>
  (await propsForCommerce({query, token: null, products: []})).props

it.each([
  ['one coupon', {coupon: 'a'}, 'a'],
  ['one code', {code: 'a'}, 'a'],
  ['a coupon given twice', {coupon: ['a', 'b']}, 'a'],
  ['a code given twice', {code: ['a', 'b']}, 'a'],
  ['both, given twice', {code: ['a', 'b'], coupon: ['c', 'd']}, 'a'],
])('looks up the first value of %s', async (_name, query, id) => {
  await props(query)
  expect(getCoupon.mock.calls).toEqual([[{where: {OR: [{id}, {code: id}]}}]])
})

it('passes on one coupon, never a list', async () => {
  expect(await props({coupon: ['a', 'b']})).toMatchObject({
    couponIdFromCoupon: 'a',
  })
})

it('looks nothing up without a code', async () => {
  await props({})
  expect(getCoupon).not.toHaveBeenCalled()
})
