import {prisma} from '@skillrecordings/database'
import {PURCHASE_TAGGING_FAILED_EVENT} from '@skillrecordings/inngest'
import type {Inngest} from 'inngest'
import {convertkitTagPurchase} from './convertkit-tag-purchase'

/**
 * The job that finishes a tag the Stripe webhook couldn't. The webhook can't
 * fail for it, so every site that sells needs this in its Inngest functions.
 */
export const retryPurchaseTagging = (inngest: Inngest.Any) =>
  inngest.createFunction(
    {
      id: 'retry-purchase-tagging',
      name: 'Retry Purchase Tagging',
      retries: 10,
    },
    {event: PURCHASE_TAGGING_FAILED_EVENT},
    async ({event, step}) =>
      step.run('tag purchase in convertkit', async () => {
        const purchase = await prisma.purchase.findUnique({
          where: {id: event.data.purchaseId},
          include: {user: true},
        })
        if (!purchase?.user?.email) {
          return {tagged: false, reason: 'no purchase with an email address'}
        }
        const {tagged, reason} = await convertkitTagPurchase(
          purchase.user.email,
          purchase,
        )
        return {tagged, reason}
      }),
  )
