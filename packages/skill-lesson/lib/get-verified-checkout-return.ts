import type {getSdk} from '@skillrecordings/database'
import type {PaymentOptions} from '@skillrecordings/commerce-server'

type StripeProvider = PaymentOptions['providers']['stripe']
type CheckoutSdk = Pick<
  ReturnType<typeof getSdk>,
  'getOwnedCheckoutPurchase' | 'getPurchaseForStripeCharge'
>

export async function loadCheckoutReturn({
  stripe,
  subject,
  sessionId,
  purchaseId,
  provider,
  sdk,
}: {
  stripe: StripeProvider
  subject: string | undefined
  sessionId: string | string[] | undefined
  purchaseId: string | string[] | undefined
  provider: string | string[] | undefined
  sdk: CheckoutSdk
}) {
  const session = singleReference(sessionId)
  const id = singleReference(purchaseId)
  const reference = id
    ? {purchaseId: id}
    : session
    ? {sessionId: session}
    : null
  if (subject && reference) {
    const purchase = await sdk.getOwnedCheckoutPurchase(subject, reference)
    if (purchase?.userId === subject) {
      // The DB authorizes the receipt. Stripe can only enrich the owner's view
      // using the recorded session, never a client-supplied override.
      const recordedSession = purchase.merchantSession?.identifier
      const info =
        stripe && recordedSession
          ? await stripe.getPurchaseInfo(recordedSession).catch(() => {
              console.warn('checkout_return_owner_details_unavailable', {
                cause: 'stripe_lookup_failed',
              })
              return null
            })
          : null
      return {
        kind: 'owner' as const,
        purchase,
        info:
          info?.email &&
          info.chargeIdentifier === purchase.merchantCharge?.identifier
            ? info
            : null,
      }
    }
  }

  const verified =
    provider === undefined || provider === 'stripe'
      ? await getVerifiedCheckoutReturn(
          stripe,
          session,
          sdk.getPurchaseForStripeCharge,
        )
      : null
  const merchantChargeId = verified?.purchase.merchantChargeId
  if (merchantChargeId) return {kind: 'guest' as const, merchantChargeId}
  return subject ? {kind: 'owner_fallback' as const} : null
}

function singleReference(value: string | string[] | undefined) {
  return typeof value === 'string' && value ? value : undefined
}

async function getVerifiedCheckoutReturn(
  stripe: PaymentOptions['providers']['stripe'],
  sessionId: string | string[] | undefined,
  getPurchaseForStripeCharge: ReturnType<
    typeof getSdk
  >['getPurchaseForStripeCharge'],
) {
  if (!stripe || typeof sessionId !== 'string' || !sessionId) return null

  const info = await stripe.getPaidCheckoutReturn(sessionId)
  if (!info) return null

  const purchase = await getPurchaseForStripeCharge(info.chargeIdentifier)
  if (!purchase || purchase.merchantSession?.identifier !== sessionId)
    return null

  return {info, purchase}
}
