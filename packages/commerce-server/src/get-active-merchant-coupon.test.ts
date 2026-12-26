import {getSdk} from '@skillrecordings/database'
import {getActiveMerchantCoupon} from './get-active-merchant-coupon'

jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))

const sale = {
  id: 'sale',
  merchantCouponId: 'mc-25',
  percentageDiscount: 0.25,
}
const saleCoupons = {
  defaultCoupon: sale,
  defaultMerchantCoupon: {id: 'mc-25', percentageDiscount: 0.25},
}
const coupon = (
  percentageDiscount: number,
  restrictedToProductId?: string,
) => ({
  id: 'from-link',
  maxUses: -1,
  usedCount: 0,
  expires: null,
  restrictedToProductId: restrictedToProductId ?? null,
  merchantCoupon: {id: 'mc-link', percentageDiscount},
})

const quote = (fromLink: unknown, onSale: unknown) => {
  jest.mocked(getSdk).mockReturnValue({
    getDefaultCoupon: async () => onSale,
    couponForIdOrCode: async () => fromLink,
  } as any)
  return getActiveMerchantCoupon({
    productId: 'course',
    siteCouponId: 'from-link',
    code: undefined,
  })
}

it('keeps the sale when the coupon is for another product', async () => {
  expect(await quote(coupon(0.9, 'bundle'), saleCoupons)).toEqual({
    activeMerchantCoupon: saleCoupons.defaultMerchantCoupon,
    usedCouponId: 'sale',
    defaultCoupon: sale,
  })
})

it('uses no coupon when it is for another product and nothing is on sale', async () => {
  expect(await quote(coupon(0.9, 'bundle'), undefined)).toEqual({
    activeMerchantCoupon: null,
    usedCouponId: undefined,
  })
})

it.each([
  ['this product', 'course'],
  ['every product', undefined],
])('uses a better coupon for %s, on sale or not', async (_, product) => {
  for (const onSale of [saleCoupons, undefined]) {
    expect(await quote(coupon(0.5, product), onSale)).toEqual({
      activeMerchantCoupon: {id: 'mc-link', percentageDiscount: 0.5},
      usedCouponId: 'from-link',
    })
  }
})

it('keeps a sale that beats the coupon', async () => {
  expect(await quote(coupon(0.1, 'course'), saleCoupons)).toMatchObject({
    usedCouponId: 'sale',
  })
})
