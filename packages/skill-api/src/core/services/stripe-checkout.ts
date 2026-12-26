import {OutgoingResponse} from '../index'
import {SkillRecordingsHandlerParams} from '../types'
import {
  Product,
  Purchase,
  UpgradableProducts,
  getSdk,
  prisma,
} from '@skillrecordings/database'
import {first, isEmpty} from 'lodash'
import {add} from 'date-fns'
import {
  getCalculatedPrice,
  getFixedDiscountForIndividualUpgrade,
  liftsRegionLimit,
} from '@skillrecordings/commerce-server'
import {
  alreadyUpgraded,
  signInToUpgrade,
  upgradeNotChecked,
} from './checkout-refusal'
import {getToken} from 'next-auth/jwt'
import {NextApiRequest} from 'next'
import {z} from 'zod'
import {SkillRecordingsOptions} from '../../next'
import {
  defaultContext as defaultStripeContext,
  Stripe,
} from '@skillrecordings/stripe-sdk'

const {stripe: defaultStripe} = defaultStripeContext

/** The first of these that is a page on the site the form was sent from. */
const pageOnThisSite = (
  {headers}: SkillRecordingsHandlerParams['req'],
  pages: unknown[],
) =>
  pages.find(
    (page): page is string =>
      typeof page === 'string' && page.startsWith(`${headers?.origin}/`),
  ) ?? '/buy'

const buildSearchParams = (params: object) => {
  // implementing this instead of using `URLSearchParams` because that API
  // does URL encoding of values in the URL like the curly braces in
  // `session_id={CHECKOUT_SESSION_ID}` which needs to get passed to stripe
  // as is.
  if (isEmpty(params)) {
    return ''
  } else {
    const paramsAsString = Object.entries(params)
      .map(([key, value]) => {
        return `${key}=${value}`
      })
      .join('&')

    return paramsAsString
  }
}

/**
 * Given a specific user we want to lookup their Stripe
 * customer ID and if one doesn't exist we will
 * create it.
 * @param userId
 */
async function findOrCreateStripeCustomerId(userId: string, stripe: Stripe) {
  const user = await prisma.user.findUnique({
    where: {
      id: userId as string,
    },
    include: {
      merchantCustomers: true,
    },
  })

  if (user) {
    const customerId =
      user && user.merchantCustomers
        ? first(
            user.merchantCustomers.filter(
              (mc) => !mc.identifier.startsWith('no_stripe_customer_id'),
            ),
          )?.identifier
        : false

    if (customerId) {
      return customerId
    } else {
      const merchantAccount = await prisma.merchantAccount.findFirst({
        where: {
          status: 1,
          label: 'stripe',
        },
      })
      if (merchantAccount) {
        const customer = await stripe.customers.create({
          email: user.email,
          metadata: {
            userId: user.id,
          },
        })
        await prisma.merchantCustomer.create({
          data: {
            identifier: customer.id,
            merchantAccountId: merchantAccount.id,
            userId,
          },
        })
        return customer.id
      }
    }
  }
  return false
}

export class CheckoutError extends Error {
  couponId?: string
  productId: string

  constructor(message: string, productId: string, couponId?: string) {
    super(message)
    this.name = 'CheckoutError'
    this.couponId = couponId
    this.productId = productId
  }
}

const buildCouponNameWithProductName = (
  pre: string,
  productName: string,
  post: string,
): string => {
  // Calculate the total length without the ellipsis
  const totalLength = pre.length + productName.length + post.length

  // If total length exceeds 40 characters
  if (totalLength > 40) {
    // Calculate the number of characters to truncate from productName
    const excess = totalLength - 40 + 3 // 3 is for the length of ellipsis "..."
    productName = productName.slice(0, -excess) + '...'
  }

  // Return the concatenated string
  return pre + productName + post
}

const buildCouponName = (
  upgradeFromPurchase:
    | (Purchase & {
        product: Product
      })
    | null,
  productId: string,
  availableUpgrade: UpgradableProducts | null,
  purchaseWillBeRestricted: boolean,
  stripeCouponPercentOff: number,
) => {
  let couponName = null

  if (
    upgradeFromPurchase?.status === 'Restricted' &&
    !purchaseWillBeRestricted &&
    upgradeFromPurchase.productId === productId
  ) {
    // if its the same productId and we are going from PPP to Unrestricted
    couponName = 'Unrestricted'
  } else if (availableUpgrade && upgradeFromPurchase?.status === 'Valid') {
    // if there is an availableUpgrade (e.g. Core -> Bundle) and the original purchase wasn't region restricted
    couponName = buildCouponNameWithProductName(
      'Upgrade from ',
      upgradeFromPurchase.product.name,
      '',
    )
  } else if (
    availableUpgrade &&
    upgradeFromPurchase?.status === 'Restricted' &&
    purchaseWillBeRestricted
  ) {
    // if there is an availableUpgrade (e.g. Core -> Bundle) and we are staying PPP
    // betterCouponName = `Upgrade from ${
    //   upgradeFromPurchase.product.name
    // } + PPP ${stripeCouponPercentOff * 100}% off`
    couponName = buildCouponNameWithProductName(
      'Upgrade from ',
      upgradeFromPurchase.product.name,
      ` + PPP ${Math.floor(stripeCouponPercentOff * 100)}% off`,
    )
  } else if (
    availableUpgrade &&
    upgradeFromPurchase?.status === 'Restricted' &&
    !purchaseWillBeRestricted
  ) {
    // if there is an availableUpgrade (e.g. Core -> Bundle) and we are going from PPP to Unrestricted
    // couponName = `Unrestricted Upgrade from ${upgradeFromPurchase.product.name}`
    couponName = buildCouponNameWithProductName(
      'Unrestricted Upgrade from ',
      upgradeFromPurchase.product.name,
      '',
    )
  } else {
    // we don't expect to hit this case
    couponName = 'Discount'
  }

  return couponName
}

const LoadedProductSchema = z.object({
  id: z.string(),
  merchantProducts: z
    .array(
      z.object({
        identifier: z.string(),
        merchantPrices: z
          .array(
            z.object({
              identifier: z.string(),
            }),
          )
          .nonempty({message: 'MerchantPrice is missing'}),
      }),
    )
    .nonempty({message: 'MerchantProduct is missing'}),
})

export async function stripeCheckout({
  params,
  options,
}: {
  params: SkillRecordingsHandlerParams
  options: SkillRecordingsOptions
}): Promise<OutgoingResponse> {
  try {
    const {req} = params
    const token = await getToken({req: req as unknown as NextApiRequest})

    const ip_address = req.headers['x-forwarded-for'] as string

    let errorRedirectUrl: string | undefined = undefined
    let checkingUpgrade = false

    const stripe =
      options.paymentOptions?.providers.stripe?.paymentClient || defaultStripe

    if (!stripe) {
      throw new Error('Stripe client is missing')
    }

    try {
      const {getMerchantCoupon, getUpgradedPurchaseIds} = getSdk()
      const {
        productId,
        quantity: queryQuantity = 1,
        couponId,
        userId,
        upgradeFromPurchaseId,
        bulk = false,
        cancelUrl = `${req.headers.origin}/buy`,
        usedCouponId,
      } = req.query

      errorRedirectUrl = req.query.errorRedirectUrl

      if (typeof productId !== 'string' || !productId) {
        throw new CheckoutError('No product was found', String(productId))
      }

      const quantity = Number(queryQuantity)

      const isForTeam = quantity !== 1 || bulk === 'true'

      // Seats for a team never upgrade the buyer's own purchase.
      const mayUpgrade = Boolean(upgradeFromPurchaseId) && !isForTeam

      // The buyer is the person signed in. The page also names who it showed
      // the price to. When that is someone else, or their session has ended,
      // going on would drop their credit without a word.
      if (mayUpgrade && (!token?.sub || (userId && userId !== token.sub))) {
        return signInToUpgrade(
          pageOnThisSite(req, [req.query.cancelUrl, req.headers.referer]),
        )
      }

      checkingUpgrade = mayUpgrade

      const user = token?.sub
        ? await prisma.user.findUnique({
            where: {
              id: token.sub,
            },
            include: {
              merchantCustomers: true,
            },
          })
        : false

      // Anything more they buy of a product they have team seats for is
      // another seat, and is priced as one.
      const teamPurchase =
        mayUpgrade && user
          ? await prisma.purchase.findFirst({
              where: {
                userId: user.id,
                productId,
                bulkCouponId: {not: null},
                // The ones the price on the page counts.
                status: {in: ['Valid', 'Refunded', 'Restricted']},
              },
              select: {id: true},
            })
          : null

      const upgradeFromPurchase =
        mayUpgrade && user && !teamPurchase
          ? await prisma.purchase.findFirst({
              where: {
                id: upgradeFromPurchaseId as string,
                userId: user.id,
                status: {in: ['Valid', 'Restricted']},
              },
              include: {
                product: true,
              },
            })
          : null

      const availableUpgrade = upgradeFromPurchase
        ? await prisma.upgradableProducts.findFirst({
            where: {
              upgradableFromId: upgradeFromPurchase.productId,
              upgradableToId: productId as string,
            },
          })
        : null

      const isUpgrade = Boolean(
        (availableUpgrade || upgradeFromPurchase?.status === 'Restricted') &&
          upgradeFromPurchase,
      )

      // Only one purchase can be saved as an upgrade from another, even after
      // a refund. Stop here, or the buyer pays and gets nothing.
      if (isUpgrade && upgradeFromPurchase && user) {
        const upgraded = await getUpgradedPurchaseIds([upgradeFromPurchase.id])
        if (upgraded.length > 0) return alreadyUpgraded()
      }
      checkingUpgrade = false

      const customerId = user
        ? await findOrCreateStripeCustomerId(user.id, stripe)
        : false

      const loadedProduct = await prisma.product.findFirst({
        where: {id: productId as string},
        include: {
          prices: true,
          merchantProducts: {
            where: {
              status: 1,
            },
            include: {
              merchantPrices: {
                where: {
                  status: 1,
                },
              },
            },
          },
        },
      })

      const result = LoadedProductSchema.safeParse(loadedProduct)

      if (!result.success) {
        const errorMessages = result.error.errors
          .map((err) => err.message)
          .join(', ')

        // Send `errorMessages` to Sentry so we can deal with it right away.
        console.log(`No product (${productId}) was found (${errorMessages})`)

        throw new CheckoutError(
          `No product was found`,
          String(loadedProduct?.id),
          couponId as string,
        )
      }

      const loadedProductData = result.data

      const merchantProductIdentifier =
        loadedProductData.merchantProducts[0].identifier
      const merchantPriceIdentifier =
        loadedProductData.merchantProducts[0].merchantPrices[0].identifier

      const requestedCoupon = couponId
        ? await getMerchantCoupon({
            where: {
              id: couponId as string,
            },
          })
        : null

      // Lifting a region limit has no regional price, or the limit would stay.
      const merchantCoupon =
        requestedCoupon?.type === 'ppp' &&
        liftsRegionLimit(upgradeFromPurchase, productId)
          ? null
          : requestedCoupon

      const stripeCoupon =
        merchantCoupon && merchantCoupon.identifier
          ? await stripe.coupons.retrieve(merchantCoupon.identifier)
          : false

      const stripeCouponPercentOff =
        stripeCoupon && stripeCoupon.percent_off
          ? stripeCoupon.percent_off / 100
          : 0

      let discounts = []
      let appliedPPPStripeCouponId: string | undefined | null = undefined
      let upgradedFromPurchaseId: string | undefined | null = undefined

      const TWELVE_FOUR_HOURS_FROM_NOW = Math.floor(
        add(new Date(), {hours: 12}).getTime() / 1000,
      )

      if (
        isUpgrade &&
        upgradeFromPurchase &&
        loadedProduct &&
        user &&
        customerId
      ) {
        const purchaseWillBeRestricted = merchantCoupon?.type === 'ppp'
        appliedPPPStripeCouponId = merchantCoupon?.identifier
        upgradedFromPurchaseId = upgradeFromPurchase.id

        const fixedDiscountForIndividualUpgrade =
          await getFixedDiscountForIndividualUpgrade({
            purchaseToBeUpgraded: upgradeFromPurchase,
            productToBePurchased: loadedProduct,
            purchaseWillBeRestricted,
            userId: user.id,
          })

        const fullPrice = loadedProduct.prices?.[0].unitAmount.toNumber()
        const calculatedPrice = getCalculatedPrice({
          unitPrice: fullPrice,
          percentOfDiscount: stripeCouponPercentOff || 0,
          quantity: 1,
          fixedDiscount: fixedDiscountForIndividualUpgrade,
        })

        if (calculatedPrice < fullPrice) {
          const couponName = buildCouponName(
            upgradeFromPurchase,
            productId,
            availableUpgrade,
            purchaseWillBeRestricted,
            stripeCouponPercentOff,
          )

          const amount_off_in_cents = Math.round(
            (fullPrice - calculatedPrice) * 100,
          )

          const coupon = await stripe.coupons.create({
            amount_off: amount_off_in_cents,
            name: couponName,
            max_redemptions: 1,
            redeem_by: TWELVE_FOUR_HOURS_FROM_NOW,
            currency: 'USD',
            applies_to: {
              products: [merchantProductIdentifier],
            },
          })

          discounts.push({
            coupon: coupon.id,
          })
        }
      } else if (merchantCoupon && merchantCoupon.identifier) {
        // no ppp for bulk purchases
        const isNotPPP = merchantCoupon.type !== 'ppp'
        if (isNotPPP || !isForTeam) {
          appliedPPPStripeCouponId =
            merchantCoupon.type === 'ppp'
              ? merchantCoupon?.identifier
              : undefined
          const {id} = await stripe.promotionCodes.create({
            coupon: merchantCoupon.identifier,
            max_redemptions: 1,
            expires_at: TWELVE_FOUR_HOURS_FROM_NOW,
          })
          discounts.push({
            promotion_code: id,
          })
        }
      }

      if (!loadedProduct) {
        throw new CheckoutError('No product was found', productId as string)
      }

      let successUrl: string = (() => {
        const baseQueryParams = {
          session_id: '{CHECKOUT_SESSION_ID}',
          provider: 'stripe',
        }

        if (isUpgrade) {
          const queryParamString = buildSearchParams({
            ...baseQueryParams,
            upgrade: 'true',
          })
          const url = `${process.env.NEXT_PUBLIC_URL}/welcome?${queryParamString}`

          return url
        } else {
          const queryParamString = buildSearchParams(baseQueryParams)

          const url = `${process.env.NEXT_PUBLIC_URL}/thanks/purchase?${queryParamString}`
          return url
        }
      })()

      const metadata = {
        ...(Boolean(availableUpgrade && upgradeFromPurchase) && {
          upgradeFromPurchaseId: upgradeFromPurchaseId as string,
        }),
        bulk: isForTeam ? 'true' : 'false',
        ...(appliedPPPStripeCouponId && {appliedPPPStripeCouponId}),
        ...(upgradedFromPurchaseId && {upgradedFromPurchaseId}),
        country:
          (req.headers['x-vercel-ip-country'] as string) ||
          process.env.DEFAULT_COUNTRY ||
          'US',
        ip_address,
        ...(usedCouponId && {usedCouponId}),
        productId: loadedProduct.id,
        product: loadedProduct.name,
        ...(user && {userId: user.id}),
        siteName: process.env.NEXT_PUBLIC_APP_NAME,
      }

      const session = await stripe.checkout.sessions.create({
        discounts,
        line_items: [
          {
            price: merchantPriceIdentifier,
            quantity: Number(quantity),
          },
        ],
        expires_at: TWELVE_FOUR_HOURS_FROM_NOW,
        mode: 'payment',
        success_url: successUrl,
        cancel_url: cancelUrl,
        ...(customerId && {customer: customerId}),
        metadata,
        payment_intent_data: {
          metadata,
        },
      })

      if (session.url) {
        return {
          redirect: session.url,
          status: 303,
        }
      } else {
        throw new CheckoutError(
          'no-stripe-session',
          loadedProduct.id,
          couponId as string,
        )
      }
    } catch (err: any) {
      if (checkingUpgrade) {
        console.error('Could not check for an earlier upgrade', err)
        return upgradeNotChecked()
      }

      if (errorRedirectUrl) {
        return {
          redirect: errorRedirectUrl,
          status: 303,
        }
      }

      return {
        status: 500,
        body: {error: true, message: err.message},
      }
    }
  } catch (error: any) {
    return {
      status: 500,
      body: {error: true, message: error.message},
    }
  }
}
