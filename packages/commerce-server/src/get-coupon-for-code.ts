import {getSdk} from '@skillrecordings/database'
import {validateCoupon} from './validate-coupon'

export async function getCouponForCode(
  code: string | undefined,
  productIds: string[] = [],
) {
  const {getCoupon} = getSdk()

  const couponFromCode =
    code &&
    (await getCoupon({
      where: {OR: [{id: code as string}, {code: code as string}]},
    }))

  if (couponFromCode) {
    return {
      id: couponFromCode.id,
      percentageDiscount: couponFromCode.percentageDiscount,
      expires: couponFromCode.expires,
      restrictedToProductId: couponFromCode.restrictedToProductId,
      merchantCouponId: couponFromCode.merchantCouponId,
      ...validateCoupon(couponFromCode, productIds),
    }
  }
}
