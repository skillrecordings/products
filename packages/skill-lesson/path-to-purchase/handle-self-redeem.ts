/**
 * handle self redeeming of a seat in bulk purchase
 * @param {string} email current user's email from session
 * @param {string} bulkCouponId current user's bulk coupon id from purchase
 * @param {(params) => void} callback function to be called after attempting coupon redemption
 */
import type {Purchase} from '@skillrecordings/database'
import {
  redeemFullPriceCoupon,
  type RedeemProblem,
} from './redeem-full-price-coupon'

type CallbackParams =
  | {status: 'success'; redeemedPurchase: Purchase}
  | {status: 'failed'; problem: RedeemProblem}

export async function handleSelfRedeem(
  email: string,
  bulkCouponId: string,
  productId: string | undefined,
  callback: (params: CallbackParams) => void,
) {
  const productIds = productId ? [productId] : []

  const result = await redeemFullPriceCoupon({
    email,
    couponId: bulkCouponId,
    productIds,
    sendEmail: false,
  })
  if (result.problem) {
    callback({status: 'failed', problem: result.problem})
  } else {
    // The seat is theirs already, so go on even if this fails.
    await fetch('/api/auth/session?update').catch(() => {})
    callback({status: 'success', redeemedPurchase: result.purchase})
  }
}
