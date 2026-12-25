import {ParsedUrlQuery} from 'querystring'
import {getSdk} from '@skillrecordings/database'
import {convertToSerializeForNextResponse} from './prisma-next-serializer'
import {firstQueryValue} from './first-query-value'
import {getCouponForCode} from './get-coupon-for-code'
import type {SanityProduct} from './@types'

export async function propsForCommerce({
  query,
  token,
  products,
}: {
  query: ParsedUrlQuery
  token: {sub?: string} | null
  products: SanityProduct[]
}) {
  const productIds = products.map((product) => product.productId)

  const coupon = firstQueryValue(query.coupon)
  const codeFromQueryParams = firstQueryValue(query.code) || coupon
  const couponFromCode = await getCouponForCode(codeFromQueryParams, productIds)

  const allowPurchase =
    Boolean(process.env.NEXT_PUBLIC_SELLING_LIVE === 'true') ||
    Boolean(query.allowPurchase)

  const {getPurchasesForUser} = getSdk()

  const purchases = token?.sub
    ? await getPurchasesForUser(token.sub as string)
    : false

  const couponIdFromCoupon =
    coupon || (couponFromCode?.isValid && couponFromCode.id)

  return {
    props: {
      ...(token?.sub ? {userId: token?.sub} : {}),
      ...(couponFromCode && {
        couponFromCode: convertToSerializeForNextResponse(couponFromCode),
      }),
      ...(couponIdFromCoupon && {couponIdFromCoupon}),
      ...(purchases && {
        purchases: [
          ...purchases
            .filter((purchase) =>
              ['Valid', 'Restricted'].includes(purchase.status),
            )
            .map((purchase) =>
              convertToSerializeForNextResponse({
                ...purchase,
                totalAmount:
                  // because serializer doesnt handle 0.00
                  typeof purchase.totalAmount === 'object'
                    ? purchase.totalAmount.toNumber()
                    : purchase.totalAmount,
              }),
            ),
        ],
      }),
      products,
      allowPurchase,
    },
  }
}
