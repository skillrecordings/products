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
      // Nothing runs after the last try, so someone has to look.
      onFailure: async ({event}) => {
        // An alarm watches for this name.
        console.error('kit.purchase_tag.gave_up', {
          shop: inngest.id,
          purchaseId: event.data.event.data.purchaseId,
        })
      },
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
        // It may have been refunded since.
        if (!['Valid', 'Restricted'].includes(purchase.status)) {
          return {tagged: false, reason: `purchase is ${purchase.status}`}
        }
        return convertkitTagPurchase(purchase.user.email, purchase, {
          retry: true,
        })
      }),
  )
