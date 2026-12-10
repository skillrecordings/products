import type {getSdk} from '@skillrecordings/database'
import type {PaymentOptions} from '@skillrecordings/commerce-server'

export async function getVerifiedCheckoutReturn(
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
