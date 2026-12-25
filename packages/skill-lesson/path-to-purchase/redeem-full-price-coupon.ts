import type {Purchase} from '@skillrecordings/database'

/** Why nothing was claimed. The server's own message can name the code. */
export type RedeemProblem = 'dead-link' | 'already-owned' | 'failed'

/** All the server says about a claimed seat. */
export type ClaimedPurchase = Pick<Purchase, 'id'>

export type RedeemResult =
  | {
      purchase: ClaimedPurchase
      redeemingForCurrentUser: boolean
      problem?: undefined
    }
  | {problem: RedeemProblem}

const problemFor = (message: unknown): RedeemProblem => {
  const text = String(message)
  if (text.startsWith('already-purchased-')) return 'already-owned'
  if (/^(coupon-is-invalid|team-purchase-inactive)-/.test(text))
    return 'dead-link'
  return 'failed'
}

/** Never throws: a dropped connection or a broken answer is a problem too. */
export async function redeemFullPriceCoupon({
  email,
  couponId,
  productIds,
  sendEmail = true,
}: {
  email: string
  couponId: string
  productIds: string[]
  sendEmail?: boolean
}): Promise<RedeemResult> {
  try {
    const response = await fetch(`/api/skill/redeem/coupon`, {
      method: 'post',
      body: JSON.stringify({
        email,
        couponId,
        productIds,
        sendEmail,
      }),
      headers: {
        'Content-Type': 'application/json',
      },
    })
    const {purchase, redeemingForCurrentUser, message} = await response.json()
    return purchase?.id
      ? {purchase, redeemingForCurrentUser}
      : {problem: problemFor(message)}
  } catch {
    return {problem: 'failed'}
  }
}
