import {SkillRecordingsHandlerParams} from '../types'
import {OutgoingResponse} from '../index'
import {getSdk, prisma, Prisma} from '@skillrecordings/database'
import {validateCoupon} from '@skillrecordings/commerce-server'

import {postRedemptionToSlack} from '../../server/post-to-slack'
import {PurchaseStatus} from '../../enums'
import {sendServerEmail} from '../../server'
import {type JWT} from 'next-auth/jwt'
import {v4} from 'uuid'
import {Inngest} from 'inngest'
import {NEW_PURCHASE_CREATED_EVENT} from '@skillrecordings/inngest'

export class CouponRedemptionError extends Error {
  couponId: string
  email: string
  existingPurchaseId?: string

  constructor(
    message: string,
    couponId: string,
    email: string,
    existingPurchaseId?: string,
  ) {
    super(message)
    this.name = 'CouponRedemptionError'
    this.couponId = couponId
    this.email = email
    this.existingPurchaseId = existingPurchaseId
  }
}

/** The request body is whatever was sent. Keep it only if it is text. */
const textOrEmpty = (value: unknown) => (typeof value === 'string' ? value : '')

/**
 * Whether one letter could be sent here: one @, and a dot after it. Zod's own
 * check refuses real addresses, such as those with an accent.
 */
const looksLikeEmail = (email: string) =>
  email.length <= 254 &&
  /^[^\s\0-\x1f\x7f@",;<>]+@[^\s\0-\x1f\x7f@",;<>+]+\.[^\s\0-\x1f\x7f@",;<>+]+$/.test(
    email,
  )

/** A team's code hands out seats for as long as one of its purchases stands. */
const hasStandingPurchase = (purchases: {status: string}[]) =>
  purchases.some(
    ({status}) =>
      status === PurchaseStatus.Valid || status === PurchaseStatus.Restricted,
  )

export async function redeemGoldenTicket({
  params,
  token,
}: {
  params: SkillRecordingsHandlerParams
  token: JWT | null
}): Promise<OutgoingResponse> {
  try {
    const {
      req,
      options: {nextAuthOptions},
    } = params
    const {findOrCreateUser, getCouponWithBulkPurchases} = getSdk()

    const {sendEmail = true} = req.body
    const baseEmail = textOrEmpty(req.body.email)
    const couponId = textOrEmpty(req.body.couponId)
    const productIds: string[] = Array.isArray(req.body.productIds)
      ? req.body.productIds.filter((id) => typeof id === 'string')
      : []

    // something in the chain strips out the plus and leaves a space
    const email = baseEmail.trim().replace(/ /g, '+')

    if (!looksLikeEmail(email)) throw new Error(`invaild-email-${baseEmail}`)

    const coupon = couponId ? await getCouponWithBulkPurchases(couponId) : null

    const couponValidation = validateCoupon(coupon, productIds)
    const couponInvalid = () =>
      new CouponRedemptionError(
        `coupon-is-invalid-${couponId}`,
        couponId,
        email,
      )

    if (coupon && couponValidation.isRedeemable) {
      // if the Coupon is the Bulk Coupon of a Bulk Purchase,
      // then a bulk coupon is being redeemed
      const bulkCouponRedemption = Boolean(
        coupon.bulkCouponPurchases[0]?.bulkCouponId,
      )

      const teamPurchases = coupon.bulkCouponPurchases
      const teamPurchaseInactive = () =>
        new CouponRedemptionError(
          `team-purchase-inactive-${couponId}`,
          couponId,
          email,
        )

      // Before the user lookup, so a link that no longer works creates no
      // account.
      if (teamPurchases.length > 0 && !hasStandingPurchase(teamPurchases))
        throw teamPurchaseInactive()

      const {user} = await findOrCreateUser(email)

      if (!user)
        throw new CouponRedemptionError(
          `unable-to-create-user-${email}`,
          couponId,
          email,
        )

      const redeemingForCurrentUser = token?.id === user.id

      const productId =
        (coupon.restrictedToProductId as string) ||
        process.env.NEXT_PUBLIC_DEFAULT_PRODUCT_ID

      const purchaseId = v4()

      // To ensure consistency when "redeeming a coupon", we use a DB
      // transaction to create the purchase record and update the coupon's
      // usage count atomically.
      const purchase = await prisma.$transaction(async (tx) => {
        // Others may have used this code since it was read. Hold it until this
        // seat is saved, so that claims are counted one at a time.
        const [uses] = await tx.$queryRaw<
          {maxUses: number; usedCount: number}[]
        >`
          SELECT maxUses, usedCount FROM Coupon
          WHERE id = ${coupon.id}
          FOR UPDATE`
        if (!validateCoupon({...coupon, ...uses}, productIds).isRedeemable)
          throw couponInvalid()

        // To prevent double-purchasing, check if this user already has a
        // Purchase record for this product that is valid and wasn't a bulk
        // coupon purchase.
        const existingPurchase = await tx.purchase.findFirst({
          where: {
            userId: user.id,
            productId,
            bulkCouponId: null,
            status: PurchaseStatus.Valid,
          },
          select: {
            id: true,
          },
        })

        if (existingPurchase)
          throw new CouponRedemptionError(
            `already-purchased-${email}`,
            couponId,
            email,
            existingPurchase.id,
          )

        if (teamPurchases.length > 0) {
          // The team's purchase may have changed since it was read. Look again,
          // and hold it still until the seat is saved.
          const held = await tx.$queryRaw<{status: string}[]>`
            SELECT status FROM Purchase
            WHERE id IN (${Prisma.join(teamPurchases.map(({id}) => id))})
            FOR UPDATE`
          if (!hasStandingPurchase(held)) throw teamPurchaseInactive()
        }

        const purchase = await tx.purchase.create({
          data: {
            id: purchaseId,
            userId: user.id,
            redeemedBulkCouponId: bulkCouponRedemption ? coupon.id : null,
            // TODO: rename this to `couponUsedId` for non-bulk redemption papertrail
            couponId: bulkCouponRedemption ? null : coupon.id,
            productId,
            totalAmount: 0,
          },
        })
        await tx.coupon.update({
          where: {id: coupon.id},
          data: {
            usedCount: {
              increment: 1,
            },
          },
        })
        await tx.purchaseUserTransfer.create({
          data: {
            sourceUserId: user.id,
            purchaseId,
            expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
          },
        })
        return purchase
      })

      // if it's redeemed for the current user we don't need to send a login email
      if (redeemingForCurrentUser) {
        // send an appropriate email
      } else if (sendEmail && nextAuthOptions) {
        await sendServerEmail({
          email: user.email,
          callbackUrl: `${process.env.NEXTAUTH_URL}/welcome?purchaseId=${purchase.id}`,
          nextAuthOptions,
        })
      }

      // Post to Slack to notify the team when a special-purpose coupon is
      // redeemed. Ignore redemption of bulk coupon.
      if (params.options.slack?.redeem && !bulkCouponRedemption) {
        await postRedemptionToSlack(
          user.email,
          purchase.productId,
          params.options.slack,
        )
      }

      if (process.env.INNGEST_EVENT_KEY) {
        const inngest = new Inngest({
          id:
            process.env.INNGEST_APP_NAME ||
            process.env.NEXT_PUBLIC_SITE_TITLE ||
            'Stripe Handler',
          eventKey: process.env.INNGEST_EVENT_KEY,
        })

        await inngest.send({
          name: NEW_PURCHASE_CREATED_EVENT,
          data: {
            purchaseId: purchase.id,
            productId: purchase.productId,
          },
          user,
        })
      }

      return {
        status: 200,
        // Only what the pages read. The rest of the purchase stays here.
        body: {purchase: {id: purchase.id}, redeemingForCurrentUser},
      }
    } else {
      throw couponInvalid()
    }
  } catch (error: any) {
    return {
      status: 500,
      body: {error: true, message: error.message},
    }
  }
}
