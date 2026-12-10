import {z} from 'zod'
import {publicProcedure, router} from '../trpc.server'
import {getSdk} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import {
  defaultContext as defaultStripeContext,
  eggheadReadOnlyContext,
} from '@skillrecordings/stripe-sdk'

export const invoicesRouter = router({
  getChargeDetails: publicProcedure
    .input(
      z.object({
        merchantChargeId: z.string(),
      }),
    )
    .query(async ({ctx, input: {merchantChargeId}}) => {
      const {getProduct, getPurchaseForStripeCharge, getMerchantCharge} =
        getSdk()

      const merchantCharge = await getMerchantCharge(merchantChargeId)

      try {
        if (merchantCharge && merchantCharge.identifier) {
          const {stripe} =
            merchantCharge.merchantAccount.label === 'egghead-stripe' &&
            eggheadReadOnlyContext
              ? eggheadReadOnlyContext
              : defaultStripeContext

          const charge = await stripe.charges.retrieve(
            merchantCharge.identifier,
            {
              expand: ['customer'],
            },
          )

          const purchase = await getPurchaseForStripeCharge(
            merchantCharge.identifier,
          )
          const bulkCoupon = purchase && purchase.bulkCoupon

          let quantity = 1
          if (purchase?.merchantSession?.identifier) {
            const checkoutSession = await stripe.checkout.sessions.retrieve(
              purchase?.merchantSession?.identifier,
              {expand: ['line_items']},
            )

            quantity = checkoutSession.line_items?.data[0].quantity || 1
          } else if (bulkCoupon) {
            quantity = bulkCoupon.maxUses
          }

          const product = await getProduct({
            where: {id: purchase?.productId},
          })

          if (product && charge && purchase) {
            const token = await getToken({req: ctx.req})
            const customer = charge.customer
            return {
              state: 'SUCCESS' as const,
              result: {
                product: {name: product.name},
                charge: {
                  customer: {
                    name:
                      customer &&
                      typeof customer !== 'string' &&
                      'name' in customer
                        ? customer.name
                        : null,
                    email:
                      customer &&
                      typeof customer !== 'string' &&
                      'email' in customer
                        ? customer.email
                        : null,
                  },
                  created: charge.created,
                  amount: charge.amount,
                  currency: charge.currency,
                  status: charge.status,
                  refunded: charge.refunded,
                },
                quantity,
                bulkCoupon: Boolean(bulkCoupon),
                purchaseId:
                  token?.sub === purchase.userId ? purchase.id : undefined,
              },
            }
          }
        }
      } catch (error) {
        console.error(error)
        return {
          state: 'FAILED' as const,
          error:
            'Unable to lookup the charge and related entities' +
            (error as any).message,
        }
      }

      return {
        state: 'FAILED' as const,
        error: 'Unable to lookup the charge and related entities',
      }
    }),
})
