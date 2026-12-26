import {Context, defaultContext} from './context'
import {
  findExactEmailUser,
  FoldedEmailCollisionError,
  normalizeEmailIdentity,
} from './email-identity'
import {UpgradeNotSavedError} from './upgrade-not-saved'
import {v4 as uuidv4} from 'uuid'
import {Prisma, Purchase, PurchaseUserTransferState, User} from '@prisma/client'
import {Inngest} from 'inngest'
import {PURCHASE_STATUS_UPDATED_EVENT} from '@skillrecordings/inngest'
import {defaultContext as stripeContext} from '@skillrecordings/stripe-sdk'
import Stripe from 'stripe'

export const MEGA_BUNDLE_2024_PRODUCT_ID =
  '4a3706d4-7154-45ad-b9c6-05f25fae51df'

type SDKOptions = {ctx?: Context}

/** Lookups by id take non-empty text and nothing else. */
const isTextId = (id: unknown): id is string =>
  typeof id === 'string' && id !== ''

/** Whether a search names an id that isn't one. */
const namesNoId = (where?: {id?: unknown}) =>
  where !== undefined && 'id' in where && !isTextId(where.id)

function requireTextId(id: unknown, name: string) {
  if (!isTextId(id)) throw new Error(`${name} must be a text id`)
}

export function getSdk(
  {ctx = defaultContext}: SDKOptions = {ctx: defaultContext},
) {
  return {
    async reserveSubscribeQuota(
      buckets: readonly {bucketKey: string; limit: number; expiresAt: Date}[],
    ) {
      return await ctx.prisma.$transaction(async (tx) => {
        // All callers lock buckets in the same dimension order. Each bucket's
        // key includes its window, so rollover never resets a locked row.
        for (const {bucketKey, limit, expiresAt} of buckets) {
          await tx.$executeRaw`
            INSERT INTO SubscribeRateBucket (bucketKey, \`count\`, expiresAt)
            VALUES (${bucketKey}, 0, ${expiresAt})
            ON DUPLICATE KEY UPDATE bucketKey = VALUES(bucketKey)
          `
          const rows = await tx.$queryRaw<{count: number}[]>`
            SELECT \`count\` FROM SubscribeRateBucket WHERE bucketKey = ${bucketKey} FOR UPDATE
          `
          if (rows.length !== 1)
            throw new Error('Subscribe quota row unavailable')
          if (rows[0].count >= limit)
            return {allowed: false as const, expiresAt}
        }
        const updated = await tx.subscribeRateBucket.updateMany({
          where: {bucketKey: {in: buckets.map(({bucketKey}) => bucketKey)}},
          data: {count: {increment: 1}},
        })
        if (updated.count !== buckets.length)
          throw new Error('Subscribe quota reservation incomplete')
        return {allowed: true as const}
      })
    },
    async pruneExpiredSubscribeQuota(before: Date) {
      await ctx.prisma.$executeRaw`
        DELETE FROM SubscribeRateBucket WHERE expiresAt <= ${before}
        ORDER BY expiresAt LIMIT 64
      `
    },
    async getPurchaseDetails(purchaseId: string, userId: string) {
      if (!isTextId(purchaseId) || !isTextId(userId)) return {}
      const allPurchases = await ctx.prisma.purchase.findMany({
        where: {
          userId,
        },
        select: {
          id: true,
          productId: true,
        },
      })
      const found = await ctx.prisma.purchase.findUnique({
        where: {id: purchaseId},
        select: {
          id: true,
          userId: true,
          merchantChargeId: true,
          createdAt: true,
          totalAmount: true,
          country: true,
          bulkCoupon: {
            select: {
              id: true,
              maxUses: true,
              usedCount: true,
            },
          },
          product: {
            select: {
              id: true,
              name: true,
              status: true,
            },
          },
          status: true,
        },
      })

      if (found?.userId !== userId) return {}
      const {userId: _, ...purchase} = found

      const availableUpgrades =
        purchase.status === 'Valid' || purchase.status === 'Restricted'
          ? await ctx.prisma.upgradableProducts.findMany({
              where: {
                AND: [
                  {
                    upgradableFromId: purchase?.product?.id,
                  },
                  {
                    NOT: {
                      upgradableToId: {
                        in: allPurchases.map(({productId}) => productId),
                      },
                    },
                  },
                ],
              },
              select: {
                upgradableTo: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            })
          : []

      const existingPurchase = await ctx.prisma.purchase.findFirst({
        where: {
          userId,
          productId: purchase?.product?.id,
          id: {
            not: purchaseId as string,
          },
          bulkCoupon: null,
          status: {
            in: ['Valid', 'Restricted'],
          },
        },
        select: {
          id: true,
          product: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      })
      return {
        purchase,
        existingPurchase,
        availableUpgrades,
      }
    },
    async getOwnedCheckoutPurchase(
      userId: string,
      reference: {purchaseId: string} | {sessionId: string},
    ) {
      const id =
        'purchaseId' in reference ? reference.purchaseId : reference.sessionId
      if (!isTextId(userId) || !isTextId(id)) return null
      const select = {
        id: true,
        userId: true,
        productId: true,
        totalAmount: true,
        createdAt: true,
        merchantChargeId: true,
        bulkCouponId: true,
        product: {select: {name: true}},
        merchantSession: {select: {identifier: true}},
        merchantCharge: {select: {identifier: true}},
      } as const
      if ('purchaseId' in reference) {
        const purchase = await ctx.prisma.purchase.findUnique({
          where: {id: reference.purchaseId},
          select,
        })
        return purchase?.userId === userId ? purchase : null
      }

      const matches = await ctx.prisma.purchase.findMany({
        where: {userId, merchantSession: {identifier: reference.sessionId}},
        select,
        take: 2,
      })
      if (matches.length > 1) return {kind: 'ambiguous' as const}
      return matches.length === 1 &&
        matches[0].merchantSession?.identifier === reference.sessionId
        ? matches[0]
        : null
    },
    async getGuestCheckoutInvoice(stripeChargeId: string, sessionId: string) {
      if (!isTextId(stripeChargeId) || !isTextId(sessionId)) return null
      const matches = await ctx.prisma.purchase.findMany({
        where: {
          merchantCharge: {identifier: stripeChargeId},
          merchantSession: {identifier: sessionId},
        },
        select: {
          merchantChargeId: true,
          merchantCharge: {select: {identifier: true}},
          merchantSession: {select: {identifier: true}},
        },
        take: 2,
      })
      if (matches.length !== 1) return null
      const purchase = matches[0]
      return purchase.merchantCharge?.identifier === stripeChargeId &&
        purchase.merchantSession?.identifier === sessionId
        ? purchase.merchantChargeId
        : null
    },
    async getPurchaseForStripeCharge(stripeChargeId: string) {
      if (!isTextId(stripeChargeId)) return null
      return await ctx.prisma.purchase.findFirst({
        where: {
          merchantCharge: {
            identifier: stripeChargeId,
          },
        },
        include: {
          bulkCoupon: {
            include: {
              bulkCouponPurchases: true,
            },
          },
          merchantSession: {
            select: {
              identifier: true,
              merchantAccount: {
                select: {
                  label: true,
                },
              },
            },
          },
        },
      })
    },
    async updatePurchaseStatusForCharge(
      chargeId: string,
      status: 'Valid' | 'Refunded' | 'Disputed' | 'Banned' | 'Restricted',
    ): Promise<Purchase | undefined> {
      requireTextId(chargeId, 'chargeId')
      const purchases = await ctx.prisma.purchase.findMany({
        where: {merchantCharge: {identifier: chargeId}},
        orderBy: {id: 'asc'},
      })
      const [purchase] = purchases

      if (purchase) {
        const charge = (await stripeContext.stripe.charges.retrieve(chargeId, {
          expand: ['balance_transaction'],
        })) as Stripe.Charge & {
          balance_transaction: Stripe.BalanceTransaction
        }

        // Stripe reports a refund of part of a charge the same way. Its own
        // flag says when all of it has gone back, whatever the currency.
        const isPartialRefund = status === 'Refunded' && !charge.refunded
        const purchasesToUpdate = isPartialRefund ? [] : purchases

        const activeStatuses = ['Valid', 'Restricted']
        const revokesAccess = status === 'Refunded' || status === 'Disputed'
        const bundlePurchases = revokesAccess
          ? purchasesToUpdate.filter(
              (item) => item.productId === MEGA_BUNDLE_2024_PRODUCT_ID,
            )
          : []
        // Preserve terminal parent states but revoke any active children left
        // by legacy refunds. Publish only after all eligible rows are updated.
        const [, , , updatedPurchase] = await ctx.prisma.$transaction([
          ctx.prisma.merchantCharge.update({
            where: {identifier: chargeId},
            data: {
              amount: charge.amount,
              net: charge.balance_transaction.net,
              fee: charge.balance_transaction.fee,
            },
          }),
          // Events can arrive late or together, so never lower the total.
          ctx.prisma
            .$executeRaw`UPDATE MerchantCharge SET refundAmount = GREATEST(refundAmount, ${charge.amount_refunded}) WHERE identifier = ${chargeId}`,
          ctx.prisma.purchase.updateMany({
            where: {
              id: {in: purchasesToUpdate.map(({id}) => id)},
              ...(revokesAccess && {status: {in: activeStatuses}}),
            },
            data: {status},
          }),
          ctx.prisma.purchase.findUnique({where: {id: purchase.id}}),
          ...(bundlePurchases.length
            ? [
                ctx.prisma.purchase.updateMany({
                  where: {
                    OR: bundlePurchases.map(({id}) => ({
                      id: {startsWith: `${id}~`},
                    })),
                    status: {in: activeStatuses},
                  },
                  data: {status},
                }),
              ]
            : []),
        ])
        if (process.env.INNGEST_EVENT_KEY && !isPartialRefund) {
          const inngest = new Inngest({
            id:
              process.env.INNGEST_APP_NAME ||
              process.env.NEXT_PUBLIC_SITE_TITLE ||
              'Stripe Handler',
            eventKey: process.env.INNGEST_EVENT_KEY,
          })
          await inngest.send({
            name: PURCHASE_STATUS_UPDATED_EVENT,
            data: {
              stripeChargeId: chargeId,
              status,
            },
          })
        }
        return updatedPurchase ?? undefined
      } else {
        throw new Error(`no-purchase-found-for-charge ${chargeId}`)
      }
    },
    async couponForIdOrCode({
      code,
      couponId,
    }: {
      code?: string
      couponId?: string
    }) {
      const matches = [
        ...(isTextId(couponId) ? [{id: couponId}] : []),
        ...(isTextId(code) ? [{code}] : []),
      ]
      if (matches.length === 0) return null
      return await ctx.prisma.coupon.findFirst({
        where: {
          OR: [
            {
              OR: matches,
              expires: {
                gte: new Date(),
              },
            },
            {OR: matches, expires: null},
          ],
        },
        include: {
          merchantCoupon: true,
        },
      })
    },
    async availableUpgradesForProduct(purchases: any, productId: string) {
      return purchases
        ? await ctx.prisma.upgradableProducts.findMany({
            where: {
              upgradableFromId: {
                in: purchases.map(({productId}: Purchase) => productId),
              },
              upgradableToId: productId,
            },
            select: {
              upgradableTo: {
                select: {
                  id: true,
                  name: true,
                },
              },
              upgradableFrom: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          })
        : []
    },
    async completeLessonProgressForUser({
      userId,
      lessonId,
    }: {
      userId: string
      lessonId?: string
    }) {
      requireTextId(userId, 'userId')
      let lessonProgress = await ctx.prisma.lessonProgress.findFirst({
        where: {
          userId,
          lessonId,
        },
      })

      const now = new Date()

      if (lessonProgress) {
        if (!lessonProgress.completedAt) {
          lessonProgress = await ctx.prisma.lessonProgress.update({
            where: {id: lessonProgress.id},
            data: {
              completedAt: now,
              updatedAt: now,
            },
          })
        }
      } else {
        lessonProgress = await ctx.prisma.lessonProgress.create({
          data: {
            userId,
            lessonId,
            completedAt: now,
            updatedAt: now,
          },
        })
      }
      return lessonProgress
    },
    async clearLessonProgressForUser({
      userId,
      lessons,
    }: {
      userId: string
      lessons: {id: string; slug: string}[]
    }) {
      requireTextId(userId, 'userId')
      const lessonProgress = await ctx.prisma.lessonProgress.findMany({
        where: {
          userId,
          lessonId: {
            in: lessons.map(({id}) => id),
          },
        },
      })

      const now = new Date()

      await Promise.all(
        lessonProgress.map((progress) => {
          return ctx.prisma.lessonProgress.update({
            where: {id: progress.id},
            data: {
              completedAt: null,
              updatedAt: now,
            },
          })
        }),
      )
    },
    async toggleLessonProgressForUser({
      userId,
      lessonId,
      lessonSlug,
      moduleId,
    }: {
      userId: string
      lessonId?: string
      lessonSlug?: string
      moduleId?: string
    }) {
      requireTextId(userId, 'userId')
      let lessonProgress = await ctx.prisma.lessonProgress.findFirst({
        where: {
          userId,
          lessonId,
          lessonSlug,
        },
      })

      const now = new Date()

      if (lessonProgress) {
        if (lessonProgress.completedAt) {
          lessonProgress = await ctx.prisma.lessonProgress.update({
            where: {id: lessonProgress.id},
            data: {
              completedAt: null,
              updatedAt: now,
              moduleId,
            },
          })
        } else {
          lessonProgress = await ctx.prisma.lessonProgress.update({
            where: {id: lessonProgress.id},
            data: {
              completedAt: now,
              updatedAt: now,
              moduleId,
            },
          })
        }
      } else {
        lessonProgress = await ctx.prisma.lessonProgress.create({
          data: {
            userId,
            lessonId,
            lessonSlug,
            moduleId,
            completedAt: now,
            updatedAt: now,
          },
        })
      }
      return lessonProgress
    },
    async getLessonProgressForUser(userId: string) {
      if (!isTextId(userId)) return
      const userProgress = await ctx.prisma.user.findUnique({
        where: {id: userId},
        include: {
          lessonProgresses: {
            orderBy: {
              updatedAt: 'desc',
            },
          },
        },
      })
      return userProgress?.lessonProgresses
    },
    async getLessonProgresses() {
      const progresses = await ctx.prisma.lessonProgress.findMany({
        orderBy: {
          completedAt: 'asc',
        },
      })
      return progresses
    },
    async getLessonProgressCountsByDate() {
      type ProgressCount = {
        count: number
        completedAt: string
      }

      const progressCountsByDate = await ctx.prisma.$queryRaw<
        ProgressCount[]
      >`select
        count(*) as count,
        progressInRange.completedAt as completedAt
      from (
        select
          DATE_FORMAT(completedAt, '%Y-%m-%d') as completedAt
        from LessonProgress
        where completedAt > (now() - interval 45 day)
        order by completedAt desc
      ) as progressInRange
      group by progressInRange.completedAt
      order by progressInRange.completedAt asc;
      `

      return progressCountsByDate
    },
    async getPurchaseWithUser(purchaseId: string) {
      if (!isTextId(purchaseId)) return null
      const purchase = await ctx.prisma.purchase.findUnique({
        where: {id: purchaseId},
        include: {
          user: true,
        },
      })
      return purchase?.status === 'Valid' || purchase?.status === 'Restricted'
        ? purchase
        : null
    },
    async getCouponWithBulkPurchases(couponId: string) {
      if (!isTextId(couponId)) return null
      return await ctx.prisma.coupon.findUnique({
        where: {id: couponId},
        include: {
          bulkCouponPurchases: {
            select: {id: true, bulkCouponId: true, status: true},
          },
        },
      })
    },
    async getPurchase(args: Prisma.PurchaseFindFirstArgs) {
      if (namesNoId(args.where)) return null
      return await ctx.prisma.purchase.findFirst(args)
    },
    async getPurchases(args?: Prisma.PurchaseFindManyArgs) {
      return await ctx.prisma.purchase.findMany(args)
    },
    async getPurchasesForUser(userId?: string) {
      const purchases = isTextId(userId)
        ? await ctx.prisma.purchase.findMany({
            orderBy: {
              createdAt: 'desc',
            },
            where: {
              userId,
              status: {
                in: ['Valid', 'Refunded', 'Restricted'],
              },
            },
            select: {
              id: true,
              status: true,
              merchantChargeId: true,
              productId: true,
              createdAt: true,
              totalAmount: true,
              country: true,
              bulkCoupon: {
                select: {
                  id: true,
                  maxUses: true,
                  usedCount: true,
                },
              },
              redeemedBulkCouponId: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  productType: true,
                  status: true,
                },
              },
              upgradedFromId: true,
            },
          })
        : []

      return purchases
    },
    async getMerchantProduct(stripeProductId: string) {
      if (!isTextId(stripeProductId)) return null
      return ctx.prisma.merchantProduct.findUnique({
        where: {
          identifier: stripeProductId,
        },
      })
    },
    async getMerchantCharge(merchantChargeId: string) {
      return await ctx.prisma.merchantCharge.findUnique({
        where: {
          id: merchantChargeId,
        },
        select: {
          id: true,
          identifier: true,
          merchantProductId: true,
          merchantAccount: {
            select: {
              id: true,
              label: true,
            },
          },
        },
      })
    },
    /**
     * Which of these purchases were already upgraded. Each can be only once,
     * whatever became of the upgrade: refunded, given away or another product.
     */
    async getUpgradedPurchaseIds(purchaseIds: string[]): Promise<string[]> {
      const upgrades = await ctx.prisma.purchase.findMany({
        where: {upgradedFromId: {in: purchaseIds}},
        select: {upgradedFromId: true},
      })
      return upgrades.flatMap(({upgradedFromId}) => upgradedFromId ?? [])
    },
    async createMerchantChargeAndPurchase(options: {
      userId: string
      productId: string
      stripeChargeId: string
      stripeCouponId?: string
      merchantAccountId: string
      merchantProductId: string
      merchantCustomerId: string
      stripeChargeAmount: number
      quantity?: number
      bulk?: boolean
      checkoutSessionId: string
      appliedPPPStripeCouponId: string | undefined
      upgradedFromPurchaseId: string | undefined
      usedCouponId: string | undefined
      country?: string
    }): Promise<Purchase> {
      const {
        userId,
        stripeChargeId,
        stripeCouponId,
        merchantAccountId,
        merchantProductId,
        merchantCustomerId,
        productId,
        stripeChargeAmount,
        quantity = 1,
        checkoutSessionId,
        appliedPPPStripeCouponId,
        upgradedFromPurchaseId,
        country,
        usedCouponId,
      } = options

      const findPurchaseForCharge = async () => {
        const existingMerchantCharge =
          await ctx.prisma.merchantCharge.findFirst({
            where: {
              identifier: stripeChargeId,
            },
          })
        return existingMerchantCharge
          ? await ctx.prisma.purchase.findFirst({
              where: {merchantChargeId: existingMerchantCharge.id},
            })
          : null
      }

      // check if a purchase already exists for this Stripe Merchant Charge
      // ID. if so, return that instead of trying to recreate all of the
      // records. this will avoid unique identifier errors and duplicate
      // records.
      const existingPurchaseForCharge = await findPurchaseForCharge()

      // EARLY RETURN with the existing purchase in case the webhook is being re-run
      if (existingPurchaseForCharge) {
        return existingPurchaseForCharge
      }

      // we are using uuids so we can generate this!
      // this is needed because the following actions
      // are dependant
      const merchantChargeId = uuidv4()
      const purchaseId = uuidv4()

      const charge = (await stripeContext.stripe.charges.retrieve(
        stripeChargeId,
        {
          expand: ['balance_transaction'],
        },
      )) as Stripe.Charge & {
        balance_transaction: Stripe.BalanceTransaction
      }

      const merchantCharge = ctx.prisma.merchantCharge.create({
        data: {
          id: merchantChargeId,
          userId,
          identifier: stripeChargeId,
          merchantAccountId,
          merchantProductId,
          merchantCustomerId,
          amount: charge.amount,
          net: charge.balance_transaction.net,
          fee: charge.balance_transaction.fee,
          refundAmount: charge.amount_refunded,
        },
      })

      // if this user has already purchased this product, then an additional
      // purchase (even for only 1 seat) should be processed as a bulk
      // purchase so that they can distribute the seat to someone else.
      //
      // if an existingPurchase is found, but no existingBulkCoupon is found,
      // then the logic below will account for that and create a new bulk
      // coupon for the requested quantity.
      const existingPurchase = await ctx.prisma.purchase.findFirst({
        where: {
          productId,
          userId,
          status: {
            in: ['Valid', 'Restricted'],
          },
        },
      })

      // Check if this user has already purchased a bulk coupon for this
      // product, in which case, we'll be able to treat this purchase as
      // adding seats.
      const existingBulkCoupon = await ctx.prisma.coupon.findFirst({
        where: {
          restrictedToProductId: productId,
          bulkCouponPurchases: {
            some: {userId},
          },
        },
      })

      // Note: if the user already has a bulk purchase/coupon, then if they are
      // only adding 1 seat to the team, then it is still a "bulk purchase" and
      // we need to add it to their existing Bulk Coupon.
      const isBulkPurchase =
        quantity > 1 ||
        Boolean(existingBulkCoupon) ||
        options.bulk ||
        Boolean(existingPurchase?.status === 'Valid')

      let bulkCouponId = null
      let coupon = null

      if (isBulkPurchase) {
        bulkCouponId =
          existingBulkCoupon !== null ? existingBulkCoupon.id : uuidv4()

        // Create or Update Bulk Coupon Record
        if (existingBulkCoupon) {
          coupon = ctx.prisma.coupon.update({
            where: {
              id: existingBulkCoupon.id,
            },
            data: {
              maxUses: existingBulkCoupon.maxUses + quantity,
            },
          })
        } else {
          const merchantCoupon = stripeCouponId
            ? await ctx.prisma.merchantCoupon.findFirst({
                where: {identifier: stripeCouponId},
              })
            : null

          coupon = ctx.prisma.coupon.create({
            data: {
              id: bulkCouponId,
              restrictedToProductId: productId,
              maxUses: quantity,
              percentageDiscount: 1.0,
              status: 1,
              merchantCouponId: merchantCoupon?.id,
            },
          })
        }
      }

      const merchantSessionId = uuidv4()

      const merchantSession = ctx.prisma.merchantSession.create({
        data: {
          id: merchantSessionId,
          identifier: checkoutSessionId,
          merchantAccountId,
        },
      })

      const merchantCoupon = stripeCouponId
        ? await ctx.prisma.merchantCoupon.findFirst({
            where: {identifier: stripeCouponId},
          })
        : null

      const pppMerchantCoupon = appliedPPPStripeCouponId
        ? await ctx.prisma.merchantCoupon.findFirst({
            where: {identifier: appliedPPPStripeCouponId, type: 'ppp'},
          })
        : null

      const purchase = ctx.prisma.purchase.create({
        data: {
          id: purchaseId,
          status:
            merchantCoupon?.type === 'ppp' || Boolean(pppMerchantCoupon)
              ? 'Restricted'
              : 'Valid',
          userId,
          productId,
          merchantChargeId,
          totalAmount: stripeChargeAmount / 100,
          bulkCouponId,
          merchantSessionId,
          country,
          upgradedFromId: upgradedFromPurchaseId || null,
          couponId: usedCouponId || null,
        },
      })

      // TODO: This is a temporary fix to prevent the mega bundle from
      // transferring to the new user. We need to find a more permanent
      // solution for this.
      const oneWeekInMilliseconds =
        productId !== '4a3706d4-7154-45ad-b9c6-05f25fae51df'
          ? 1000 * 60 * 60 * 24 * 7
          : 0

      const purchaseUserTransfer = ctx.prisma.purchaseUserTransfer.create({
        data: {
          sourceUserId: userId,
          purchaseId: purchaseId,
          expiresAt: existingPurchase
            ? new Date()
            : new Date(Date.now() + oneWeekInMilliseconds),
        },
      })

      try {
        const [newPurchase] = await ctx.prisma.$transaction([
          purchase,
          merchantCharge,
          ...(coupon ? [coupon] : []),
          purchaseUserTransfer,
          merchantSession,
        ])

        return newPurchase
      } catch (error) {
        if (!upgradedFromPurchaseId) throw error
        const upgrade = await ctx.prisma.purchase.findFirst({
          where: {upgradedFromId: upgradedFromPurchaseId},
          select: {id: true},
        })
        // Stripe can deliver one event twice at the same moment, and the other
        // delivery may have saved this very payment. Never refund that. Look
        // for it last, so it can't be saved after this and mistaken for an
        // earlier upgrade.
        const saved = await findPurchaseForCharge()
        if (saved) return saved
        if (!upgrade) throw error
        throw new UpgradeNotSavedError(productId, upgradedFromPurchaseId)
      }
    },
    async findOrCreateMerchantCustomer({
      user,
      identifier,
      merchantAccountId,
    }: {
      user: User
      identifier: string
      merchantAccountId: string
    }) {
      let merchantCustomer = await ctx.prisma.merchantCustomer.findUnique({
        where: {
          identifier,
        },
      })

      if (!merchantCustomer) {
        merchantCustomer = await ctx.prisma.merchantCustomer.create({
          data: {
            userId: user.id,
            identifier,
            merchantAccountId,
          },
        })
      }

      return merchantCustomer
    },
    async findOrCreateUser(email: string, name?: string | null) {
      const key = normalizeEmailIdentity(email)
      const candidates = await ctx.prisma.user.findMany({where: {email: key}})
      let user = findExactEmailUser(candidates, key)

      if (!user) {
        if (candidates.length > 0) throw new FoldedEmailCollisionError()
        user = await ctx.prisma.user.create({data: {email, name}})
        return {user, isNewUser: true}
      }

      if (name && user.name !== name) {
        user = await ctx.prisma.user.update({
          where: {id: user.id},
          data: {name},
        })
      }

      return {user, isNewUser: false}
    },
    async getUserByEmail(email?: string | null) {
      if (!email) return null
      const key = normalizeEmailIdentity(email)
      const candidates = await ctx.prisma.user.findMany({
        where: {email: key},
        select: {
          roles: true,
          id: true,
          name: true,
          image: true,
          email: true,
          emailVerified: true,
          purchases: {
            select: {
              id: true,
              status: true,
              country: true,
              merchantChargeId: true,
              productId: true,
              createdAt: true,
              totalAmount: true,
              bulkCouponId: true,
              bulkCoupon: {
                select: {
                  maxUses: true,
                  usedCount: true,
                },
              },
              product: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      })

      return findExactEmailUser(candidates, key)
    },
    async getUserById(options: Prisma.UserFindUniqueArgs) {
      const user = await ctx.prisma.user.findUnique(options)
      return user
    },
    async getProduct(options: Prisma.ProductFindFirstArgs) {
      if (namesNoId(options.where)) return null
      const product = await ctx.prisma.product.findFirst(options)
      return product
    },
    async updateOrCreateProduct(options: Prisma.ProductUpsertArgs) {
      const product = await ctx.prisma.product.upsert(options)
      return product
    },
    async deleteProduct(options: Prisma.ProductDeleteArgs) {
      const product = await ctx.prisma.product.delete(options)
      return product
    },
    async getPrice(options: Prisma.PriceFindFirstArgs) {
      const price = await ctx.prisma.price.findFirst(options)
      return price
    },
    async getMerchantCoupon(options: Prisma.MerchantCouponFindFirstArgs) {
      if (namesNoId(options.where)) return null
      const merchantCoupon = await ctx.prisma.merchantCoupon.findFirst(options)
      return merchantCoupon
    },
    async getCoupon(options: Prisma.CouponFindFirstArgs) {
      if (namesNoId(options.where)) return null
      const coupon = await ctx.prisma.coupon.findFirst(options)
      return coupon
    },
    async getCoupons(options?: Prisma.CouponFindManyArgs) {
      const coupons = await ctx.prisma.coupon.findMany(options)
      return coupons
    },
    async getMerchantCoupons(options: Prisma.MerchantCouponFindManyArgs) {
      const merchantCoupons = await ctx.prisma.merchantCoupon.findMany(options)
      return merchantCoupons
    },
    async getDefaultCoupon(productIds?: string[]) {
      const activeSaleCoupon = await ctx.prisma.coupon.findFirst({
        where: {
          default: true,
          expires: {
            gte: new Date(),
          },
          // we either want:
          // 1) a coupon restricted to one of the given product IDs
          // 2) a coupon that isn't restricted to a product ID
          OR: [
            {
              ...(productIds && {
                restrictedToProductId: {
                  in: productIds,
                },
              }),
            },
            {
              restrictedToProductId: null,
            },
          ],
        },
        orderBy: {
          percentageDiscount: 'desc',
        },
        include: {
          merchantCoupon: true,
          product: true,
        },
      })
      if (activeSaleCoupon) {
        const {restrictedToProductId} = activeSaleCoupon
        const validForProductId = restrictedToProductId
          ? productIds?.includes(restrictedToProductId)
          : true

        const {merchantCoupon: defaultMerchantCoupon, ...defaultCoupon} =
          activeSaleCoupon
        if (validForProductId) return {defaultMerchantCoupon, defaultCoupon}
      }
    },
    async getDefaultCouponsForProducts(productIds?: string[]) {
      const activeSaleCoupons = await ctx.prisma.coupon.findMany({
        where: {
          default: true,
          expires: {
            gte: new Date(),
          },
          OR: [
            {
              ...(productIds && {
                restrictedToProductId: {
                  in: productIds,
                },
              }),
            },
            {
              restrictedToProductId: null,
            },
          ],
        },
        include: {
          merchantCoupon: true,
          product: true,
        },
      })

      return activeSaleCoupons.filter((coupon) => {
        const {restrictedToProductId} = coupon
        const validForProductId = restrictedToProductId
          ? productIds?.includes(restrictedToProductId)
          : true
        return validForProductId
      })
    },
    async transferPurchasesToNewUser({
      fromUserId,
      userId,
    }: {
      fromUserId: string
      userId: string
    }) {
      requireTextId(fromUserId, 'fromUserId')
      requireTextId(userId, 'userId')
      const chargesToUpdate = await ctx.prisma.merchantCharge.findMany({
        where: {
          userId: fromUserId,
        },
      })

      const chargeUpdates = ctx.prisma.merchantCharge.updateMany({
        where: {
          userId: fromUserId,
        },
        data: {
          userId: userId,
        },
      })

      const purchaseUpdates = ctx.prisma.purchase.updateMany({
        where: {
          merchantChargeId: {
            in: chargesToUpdate.map((c) => c.id),
          },
        },
        data: {
          userId: userId,
        },
      })

      return ctx.prisma.$transaction([chargeUpdates, purchaseUpdates])
    },
    async getPurchaseUserTransferById({id}: {id: string}) {
      return await ctx.prisma.purchaseUserTransfer.findUnique({
        where: {
          id,
        },
        include: {
          sourceUser: true,
          targetUser: true,
          purchase: true,
        },
      })
    },
    async updatePurchaseUserTransferTransferState({
      id,
      transferState,
    }: {
      id: string
      transferState: PurchaseUserTransferState
    }) {
      return await ctx.prisma.purchaseUserTransfer.update({
        where: {
          id,
        },
        data: {
          transferState,
        },
      })
    },
    async pricesOfPurchasesTowardOneBundle({
      userId,
      bundleId,
    }: {
      userId: string | undefined
      bundleId: string
    }) {
      if (userId === undefined) return []

      const upgradableProducts = await ctx.prisma.upgradableProducts.findMany({
        where: {
          upgradableToId: bundleId,
        },
      })

      const upgradableFrom = upgradableProducts.map((product) => {
        return product.upgradableFromId
      })

      const purchases = await ctx.prisma.purchase.findMany({
        where: {
          userId: userId,
          productId: {in: upgradableFrom},
          status: {
            in: ['Valid', 'Restricted'],
          },
        },
      })

      const alreadyUpgradedPurchaseIds = purchases
        .map((purchase) => {
          return purchase.upgradedFromId
        })
        .filter((id): id is string => Boolean(id))

      const purchasesNotAlreadyUpgraded = purchases.filter(
        (purchase) => !alreadyUpgradedPurchaseIds.includes(purchase.id),
      )

      const purchasedProductIds = purchasesNotAlreadyUpgraded.map(
        (purchase) => {
          return purchase.productId
        },
      )

      const prices = await ctx.prisma.price.findMany({
        where: {
          productId: {in: purchasedProductIds},
        },
      })

      return prices
    },
  }
}
