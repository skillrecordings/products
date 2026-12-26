import {z} from 'zod'
import {getSdk} from '@skillrecordings/database'
import {
  firstQueryValue,
  formatPricesForProduct,
  getActiveMerchantCoupon,
  getValidPurchases,
  liftsRegionLimit,
  propsForCommerce,
} from '@skillrecordings/commerce-server'
import {find} from 'lodash'
import {publicProcedure, router} from '../trpc.server'
import {getActiveProducts, getAllProducts} from '../../lib/products'
import {getToken} from 'next-auth/jwt'
import {SanityProduct} from '@skillrecordings/commerce-server/dist/@types'

const merchantCouponSchema = z.object({
  id: z.string(),
  type: z.string().nullable(),
})

const PricingFormattedInputSchema = z.object({
  productId: z.string().optional(),
  quantity: z.number(),
  couponId: z.string().optional(),
  code: z.string().optional(),
  merchantCoupon: merchantCouponSchema.optional(),
  upgradeFromPurchaseId: z.string().optional(),
  autoApplyPPP: z.boolean().default(false),
  bulk: z.boolean().optional(),
})

const checkForAnyAvailableUpgrades = async ({
  productId,
  purchases,
}: {
  productId: string
  purchases: Array<{id: string; productId: string; status: string}>
}) => {
  const {availableUpgradesForProduct} = getSdk()
  const validPurchases = getValidPurchases(purchases)
  const productIdsAlreadyPurchased = validPurchases.map(
    (purchase) => purchase.productId,
  )
  const productsAlreadyUpgradedFrom = validPurchases
    .map((purchase) => {
      if (!purchase.upgradedFromId) return null

      const upgradedFromPurchase = validPurchases.find(
        (innerPurchase) => innerPurchase.id === purchase.upgradedFromId,
      )
      if (!upgradedFromPurchase) return null

      return upgradedFromPurchase.productId
    })
    .filter((id): id is string => Boolean(id))

  const potentialUpgrades = await availableUpgradesForProduct(
    validPurchases,
    productId,
  )

  type AvailableUpgrade = Awaited<
    ReturnType<typeof availableUpgradesForProduct>
  >[0]
  // filter out potential upgrades that have already been purchased
  const availableUpgrades = potentialUpgrades.filter<AvailableUpgrade>(
    (
      availableUpgrade: AvailableUpgrade,
    ): availableUpgrade is AvailableUpgrade => {
      const alreadyPurchased = productIdsAlreadyPurchased.includes(
        availableUpgrade.upgradableTo.id,
      )

      // filter out upgrade paths that are no longer available.
      //
      // for instance, if a user has already done an upgrade purchase from
      // `Basic` to `Standard`, then we would no longer want to offer the
      // `Basic` to `Pro` upgrade path. Only the `Standard` to `Pro` should
      // be available at that point.
      const alreadyUpgradedFrom = productsAlreadyUpgradedFrom.includes(
        availableUpgrade.upgradableFrom.id,
      )

      return !alreadyPurchased && !alreadyUpgradedFrom
    },
  )

  return find(validPurchases, (purchase) => {
    const upgradeProductIds = availableUpgrades.map(
      (upgrade) => upgrade.upgradableFrom.id,
    )
    return upgradeProductIds.includes(purchase.productId)
  })?.id
}

const CheckForAvailableCouponsSchema = PricingFormattedInputSchema.pick({
  merchantCoupon: true,
  couponId: true,
  code: true,
  productId: true,
})
type CheckForAvailableCoupons = z.infer<typeof CheckForAvailableCouponsSchema>

const checkForAvailableCoupons = async ({
  merchantCoupon,
  couponId,
  productId,
}: CheckForAvailableCoupons) => {
  // explicit incoming merchant coupons are honored
  // without checking for other potential coupons
  // if there is no explicit incoming merchant coupon
  // we check for default/global coupon or an incoming code
  if (merchantCoupon?.id) {
    return {
      activeMerchantCoupon: merchantCoupon,
      defaultCoupon: undefined,
    }
  } else {
    const {activeMerchantCoupon, defaultCoupon, usedCouponId} =
      await getActiveMerchantCoupon({
        siteCouponId: couponId,
        productId,
        code: undefined,
      })

    const minimalDefaultCoupon = defaultCoupon && {
      expires: defaultCoupon.expires?.toISOString(),
      percentageDiscount: defaultCoupon.percentageDiscount.toString(),
    }

    return {
      activeMerchantCoupon,
      defaultCoupon: minimalDefaultCoupon,
      usedCouponId,
    }
  }
}

/** Pages pass on what the address has, and a repeated parameter is a list. */
const queryParamSchema = z
  .union([z.string(), z.array(z.string())])
  .transform(firstQueryValue)
  .optional()

export const pricing = router({
  propsForCommerce: publicProcedure
    .input(
      z.object({
        code: queryParamSchema,
        coupon: queryParamSchema,
        allowPurchase: queryParamSchema,
        productId: queryParamSchema,
      }),
    )
    .query(async ({ctx, input}) => {
      const token = await getToken({req: ctx.req})
      const {products} = await getActiveProducts()

      const {props} = await propsForCommerce({
        query: input,
        token,
        products: input.productId ? [{productId: input.productId}] : products,
      })
      return props
    }),
  formatted: publicProcedure
    .input(PricingFormattedInputSchema)
    .query(async ({ctx, input}) => {
      const {
        productId,
        quantity,
        couponId,
        merchantCoupon,
        upgradeFromPurchaseId: requestedUpgradeId,
        autoApplyPPP,
        bulk,
      } = input
      const {getPurchasesForUser, getUpgradedPurchaseIds} = getSdk()
      const token = await getToken({req: ctx.req})
      const verifiedUserId = token?.sub
      const purchases = getValidPurchases(
        await getPurchasesForUser(verifiedUserId),
      )

      if (!productId) throw new Error('productId is required')

      const country =
        (ctx.req.headers['x-vercel-ip-country'] as string) ||
        process.env.DEFAULT_COUNTRY ||
        'US'

      let upgradeFromPurchaseId: string | undefined
      if (requestedUpgradeId !== undefined) {
        // Resolve only from session purchases. Invalid explicit selections get a
        // regular quote, not an existence signal or a different automatic upgrade.
        upgradeFromPurchaseId = verifiedUserId
          ? purchases.find(({id}) => id === requestedUpgradeId)?.id
          : undefined
      } else {
        upgradeFromPurchaseId = await checkForAnyAvailableUpgrades({
          productId,
          purchases,
        })
        const restrictedPurchases = purchases.filter(
          (purchase) =>
            purchase.productId === productId &&
            purchase.status === 'Restricted',
        )
        const hasFullAccess = purchases.some(
          (purchase) =>
            purchase.productId === productId && purchase.status === 'Valid',
        )
        if (restrictedPurchases.length > 0 && !hasFullAccess) {
          // Checkout refuses to lift one purchase twice, so don't offer it.
          const lifted = await getUpgradedPurchaseIds(
            restrictedPurchases.map(({id}) => id),
          )
          upgradeFromPurchaseId = restrictedPurchases.find(
            ({id}) => !lifted.includes(id),
          )?.id
        }
      }

      const upgradeFrom = purchases.find(({id}) => id === upgradeFromPurchaseId)
      const {activeMerchantCoupon, defaultCoupon, usedCouponId} =
        await checkForAvailableCoupons({
          // Don't let a regional price they can't have hide a sale they can.
          merchantCoupon:
            merchantCoupon?.type === 'ppp' &&
            liftsRegionLimit(upgradeFrom, productId)
              ? undefined
              : merchantCoupon,
          couponId,
          productId,
        })

      const productPrices = await formatPricesForProduct({
        productId,
        country,
        quantity,
        merchantCouponId: activeMerchantCoupon?.id,
        ...(upgradeFromPurchaseId && {upgradeFromPurchaseId}),
        userId: verifiedUserId,
        autoApplyPPP,
        usedCouponId,
        bulk,
      })

      return {
        ...productPrices,
        ...(defaultCoupon && {defaultCoupon}),
      }
    }),
  defaultCoupon: publicProcedure.query(async ({ctx}) => {
    const token = await getToken({req: ctx.req})
    const verifiedUserId = token?.sub

    const {getDefaultCoupon, getPurchasesForUser} = getSdk()
    const purchases = getValidPurchases(
      await getPurchasesForUser(verifiedUserId),
    )
    const products = await getAllProducts()
    const defaultCoupons = await getDefaultCoupon(
      products.map((product: SanityProduct) => product.productId),
    )

    const defaultCoupon = defaultCoupons?.defaultCoupon

    const hasPurchasedProductFromDefaultCoupon =
      defaultCoupon &&
      purchases.some((purchase) => {
        return purchase.productId === defaultCoupon.product?.id
      })

    if (!hasPurchasedProductFromDefaultCoupon && defaultCoupon) {
      return defaultCoupon
    }

    return null
  }),
})
