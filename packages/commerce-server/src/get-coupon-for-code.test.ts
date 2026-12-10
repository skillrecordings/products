import {getSdk} from '@skillrecordings/database'
import {getCouponForCode} from './get-coupon-for-code'

jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))

test('a public coupon never includes linked purchase or charge IDs', async () => {
  const visible = {
    id: 'coupon',
    percentageDiscount: {toNumber: () => 1},
    expires: null,
    restrictedToProductId: 'course',
    merchantCouponId: 'merchant-coupon',
  }
  jest.mocked(getSdk).mockReturnValue({
    getCoupon: jest.fn().mockResolvedValue({
      ...visible,
      default: false,
      maxUses: 2,
      usedCount: 0,
      bulkPurchaseId: 'private-purchase',
      merchantChargeId: 'private-charge',
    }),
  } as unknown as ReturnType<typeof getSdk>)

  await expect(getCouponForCode('invite', ['course'])).resolves.toEqual({
    ...visible,
    isValid: true,
    isRedeemable: true,
    isExpired: false,
    isUsedUp: false,
  })
})
