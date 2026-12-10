import {inngest} from 'inngest/inngest.server'
import {CHARGE_REFUNDED_EVENT} from '@skillrecordings/inngest'
import {prisma} from '@skillrecordings/database'
import {megaBundleProductId} from './mega-bundle'
import {syncDiscordRoles} from 'inngest/functions/discord/sync-discord-roles'

export const chargeRefunded = inngest.createFunction(
  {id: 'charge-refunded', name: 'Post-Purchase - Charge Refunded'},
  {
    event: CHARGE_REFUNDED_EVENT,
  },
  async ({event, step}) => {
    const {chargeId} = event.data

    const merchantCharge = await step.run('load merchant charge', async () => {
      const merchantCharge = await prisma.merchantCharge.findUnique({
        where: {
          identifier: chargeId,
        },
        select: {
          id: true,
        },
      })

      return merchantCharge
    })

    if (!merchantCharge) {
      throw new Error('Merchant charge not found')
    }

    const purchase = await step.run('load purchase', async () => {
      return await prisma.purchase.findFirst({
        where: {
          merchantChargeId: merchantCharge.id,
        },
        select: {
          id: true,
          productId: true,
        },
      })
    })

    if (!purchase) {
      throw new Error('Purchase not found')
    }

    if (purchase.productId !== megaBundleProductId) return
    // New webhook runs update children in the same transaction as the parent.
    // Keep this path for refunds already queued by older webhook deployments.
    const updated = await step.run(
      'revoke legacy bundle children',
      async () => {
        const parent = await prisma.purchase.findUnique({
          where: {id: purchase.id},
          select: {status: true, userId: true},
        })
        if (parent?.status !== 'Refunded') return null
        const {count} = await prisma.purchase.updateMany({
          where: {
            id: {startsWith: `${purchase.id}~`},
            status: {in: ['Valid', 'Restricted']},
          },
          data: {status: 'Refunded'},
        })
        return {count, userId: parent.userId}
      },
    )

    if (updated?.count && updated.userId) {
      await step.invoke('sync Discord after legacy bundle refund', {
        function: syncDiscordRoles,
        data: {stripeChargeId: chargeId, status: 'Refunded'},
        user: {id: updated.userId},
      })
    }
  },
)
