import {getStripeSdk} from '@skillrecordings/stripe-sdk'
import {first} from 'lodash'
import Stripe from 'stripe'
import {
  StripeProviderFunction,
  PurchaseMetadata,
  PurchaseInfo,
  PurchaseInfoSchema,
} from './default-payment-options'
import {determinePurchaseType} from '../determine-purchase-type'

export const StripeProvider: StripeProviderFunction = (config) => {
  // TODO: once we're fully migrated to StripeProvider, we can remove the
  // `defaultStripeClient` option and just initialize the Stripe client
  const stripeClient =
    'defaultStripeClient' in config
      ? config.defaultStripeClient
      : new Stripe(config.stripeSecretKey, {
          apiVersion: config.apiVersion,
        })

  const {getCheckoutSession} = getStripeSdk({ctx: {stripe: stripeClient}})
  const getStripePurchaseInfo = async (
    checkoutSession: Awaited<ReturnType<typeof getCheckoutSession>>,
  ) => {
    const {customer, line_items, payment_intent, metadata} = checkoutSession
    const {email, name, id: stripeCustomerId} = customer as Stripe.Customer
    const lineItem = first(line_items?.data) as Stripe.LineItem
    const stripePrice = lineItem.price
    const quantity = lineItem.quantity || 1
    const stripeProduct = stripePrice?.product as Stripe.Product
    const {charges} = payment_intent as Stripe.PaymentIntent
    const stripeCharge = first<Stripe.Charge>(charges.data)
    const stripeChargeId = stripeCharge?.id as string
    const stripeChargeAmount = stripeCharge?.amount || 0

    // extract MerchantCoupon identifier if used for purchase
    const discount = first(lineItem.discounts)
    const stripeCouponId = discount?.discount.coupon.id

    const parsedMetadata = metadata
      ? PurchaseMetadata.parse(metadata)
      : undefined

    const purchaseType = await determinePurchaseType({
      chargeIdentifier: stripeChargeId,
      email,
    })

    const info: PurchaseInfo = {
      customerIdentifier: stripeCustomerId,
      email,
      name,
      productIdentifier: stripeProduct.id,
      product: stripeProduct,
      chargeIdentifier: stripeChargeId,
      couponIdentifier: stripeCouponId,
      quantity,
      chargeAmount: stripeChargeAmount,
      metadata: parsedMetadata,
      purchaseType,
    }

    return PurchaseInfoSchema.parse(info)
  }

  return {
    name: 'stripe',
    paymentClient: stripeClient,
    getPurchaseInfo: async (id) =>
      getStripePurchaseInfo(await getCheckoutSession(id)),
    getPaidCheckoutReturn: async (id) => {
      try {
        const session = await getCheckoutSession(id)
        if (
          session.id !== id ||
          session.status !== 'complete' ||
          session.payment_status !== 'paid' ||
          !(session.expires_at > Date.now() / 1000)
        ) {
          return null
        }
        // Guest access needs only the verified charge, not purchase metadata.
        const intent = session.payment_intent
        const charge = typeof intent === 'object' && first(intent?.charges.data)
        return charge ? {chargeIdentifier: charge.id} : null
      } catch (error) {
        const cause =
          error instanceof Stripe.errors.StripeAuthenticationError
            ? 'authentication'
            : error instanceof Stripe.errors.StripeRateLimitError
            ? 'rate_limit'
            : error instanceof Stripe.errors.StripeConnectionError
            ? 'connection'
            : error instanceof Stripe.errors.StripeInvalidRequestError
            ? error.code === 'resource_missing'
              ? 'resource_missing'
              : 'invalid_request'
            : 'lookup_failed'
        console.warn('checkout_return_stripe_failed', {cause})
        return null
      }
    },
  }
}
