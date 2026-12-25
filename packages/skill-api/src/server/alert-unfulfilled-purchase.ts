import {sendPostmarkEmail} from '../lib/postmark'

type UnfulfilledPurchaseAlert = {
  site: string
  stripeEventId: string
  buyerEmail: string
  productId: string
  livemode: boolean
  /** Set when the buyer paid to upgrade a purchase that was already upgraded. */
  alreadyUpgradedPurchaseId?: string
} & (
  | {
      checkoutSessionId: string
      paymentStatus: 'paid' | 'no_payment_required'
    }
  | {invoiceId: string}
)

export async function alertUnfulfilledPurchase(
  alert: UnfulfilledPurchaseAlert,
): Promise<void> {
  const {
    site,
    stripeEventId,
    buyerEmail,
    productId,
    livemode,
    alreadyUpgradedPurchaseId,
  } = alert
  const from = process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  const to = process.env.PURCHASE_ALERT_EMAIL ?? from
  const [referenceLabel, referenceId] =
    'checkoutSessionId' in alert
      ? ['Checkout session ID', alert.checkoutSessionId]
      : ['Invoice ID', alert.invoiceId]
  // Only invoices already in Stripe's `paid` state reach fulfilment.
  const paymentStatus =
    'checkoutSessionId' in alert ? alert.paymentStatus : 'paid'

  if (!from || !to)
    throw new Error('Unfulfilled purchase alert inbox is not configured')
  if (
    !site ||
    !stripeEventId ||
    !buyerEmail ||
    !productId ||
    !referenceId ||
    typeof livemode !== 'boolean' ||
    (paymentStatus !== 'paid' && paymentStatus !== 'no_payment_required')
  ) {
    throw new Error('Unfulfilled purchase alert is missing required details')
  }

  const [reason, whatToDo] = alreadyUpgradedPurchaseId
    ? [
        'already upgraded',
        `The buyer paid to upgrade purchase ${alreadyUpgradedPurchaseId}, but it was already upgraded once, so this one could not be saved. Refund the payment today.`,
      ]
    : [
        'ambiguous email',
        "The buyer's email resembles an existing account, so the purchase was not attached. Verify the payer, then fulfil or refund today.",
      ]
  const subject = `ACTION: paid, unfulfilled (${reason}): ${site} ${stripeEventId}`
  const text = [
    subject,
    '',
    `Site: ${site}`,
    `Stripe event ID: ${stripeEventId}`,
    `${referenceLabel}: ${referenceId}`,
    `Product ID: ${productId}`,
    `Buyer email: ${buyerEmail}`,
    `Livemode: ${livemode}`,
    `Payment status: ${paymentStatus}`,
    '',
    whatToDo,
  ].join('\n')

  try {
    const accepted = await sendPostmarkEmail({
      from,
      to,
      subject,
      text,
      headers: {'X-Stripe-Event-Id': stripeEventId},
    })
    if (accepted?.messageId && !accepted.rejected?.length) return
  } catch {
    // The provider error can contain email addresses. Do not propagate it.
  }
  throw new Error('Unfulfilled purchase alert was not accepted by Postmark')
}
