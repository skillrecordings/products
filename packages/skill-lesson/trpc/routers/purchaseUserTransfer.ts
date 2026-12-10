import {z} from 'zod'
import {getSdk} from '@skillrecordings/database'
import {TRPCError} from '@trpc/server'
import type {Theme} from 'next-auth'
import process from 'process'
import {format} from 'date-fns'
import {getToken} from 'next-auth/jwt'
import {
  type HTMLEmailParams,
  sendServerEmail,
  type TextEmailParams,
} from '@skillrecordings/skill-api'
import {publicProcedure, router} from '../trpc.server'
import mjml2html from 'mjml'
import {PURCHASE_TRANSFERRED_EVENT} from '../../inngest/events'
import {Inngest} from 'inngest'
import {defaultContext as defaultStripeContext} from '@skillrecordings/stripe-sdk'

const {stripe} = defaultStripeContext

const activeAt = (now: Date) => [{expiresAt: null}, {expiresAt: {gt: now}}]

const conflict = () =>
  new TRPCError({code: 'CONFLICT', message: 'This transfer is not available'})

async function requireActor(req: Parameters<typeof getToken>[0]['req']) {
  const token = await getToken({req})
  if (!token?.sub) throw new TRPCError({code: 'UNAUTHORIZED'})
  return token.sub
}

export const purchaseUserTransferRouter = router({
  initiate: publicProcedure
    .input(
      z.object({
        purchaseUserTransferId: z.string(),
        email: z.string().trim().email(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const sourceUserId = await requireActor(ctx.req)
      const id = input.purchaseUserTransferId
      const transfer = await ctx.prisma.purchaseUserTransfer.findUnique({
        where: {id},
      })
      if (transfer?.sourceUserId !== sourceUserId) {
        throw new TRPCError({code: 'FORBIDDEN'})
      }
      const now = new Date()
      if (
        transfer.transferState !== 'AVAILABLE' ||
        (transfer.expiresAt && transfer.expiresAt <= now)
      )
        throw conflict()

      const {user: recipient} = await getSdk({
        ctx: {prisma: ctx.prisma},
      }).findOrCreateUser(input.email.toLowerCase())
      const {count} = await ctx.prisma.purchaseUserTransfer.updateMany({
        where: {
          id,
          sourceUserId,
          transferState: 'AVAILABLE',
          OR: activeAt(new Date()),
        },
        data: {targetUserId: recipient.id, transferState: 'INITIATED'},
      })
      if (count !== 1) throw conflict()

      if (ctx.nextAuthOptions) {
        await sendServerEmail({
          email: recipient.email,
          callbackUrl: `${process.env.NEXT_PUBLIC_URL}/transfer/${id}`,
          nextAuthOptions: ctx.nextAuthOptions,
          type: 'transfer',
          html: defaultHtml,
          text: defaultText,
          expiresAt: transfer.expiresAt,
        })
      }
    }),
  cancel: publicProcedure
    .input(z.object({purchaseUserTransferId: z.string()}))
    .mutation(async ({ctx, input}) => {
      const sourceUserId = await requireActor(ctx.req)
      const id = input.purchaseUserTransferId
      return ctx.prisma.$transaction(async (tx) => {
        const transfer = await tx.purchaseUserTransfer.findUnique({where: {id}})
        if (transfer?.sourceUserId !== sourceUserId) {
          throw new TRPCError({code: 'FORBIDDEN'})
        }
        const now = new Date()
        const {count} = await tx.purchaseUserTransfer.updateMany({
          where: {
            id,
            sourceUserId,
            transferState: 'INITIATED',
            OR: activeAt(now),
          },
          data: {transferState: 'CANCELED', canceledAt: now},
        })
        if (count !== 1) throw conflict()

        return tx.purchaseUserTransfer.create({
          data: {
            purchaseId: transfer.purchaseId,
            transferState: 'AVAILABLE',
            expiresAt: transfer.expiresAt,
            sourceUserId,
          },
        })
      })
    }),
  accept: publicProcedure
    .input(z.object({purchaseUserTransferId: z.string()}))
    .mutation(async ({ctx, input}) => {
      const targetUserId = await requireActor(ctx.req)
      const id = input.purchaseUserTransferId
      const user = await ctx.prisma.user.findUnique({
        where: {id: targetUserId},
        select: {id: true, email: true, emailVerified: true, name: true},
      })
      if (!user?.emailVerified) throw new TRPCError({code: 'FORBIDDEN'})

      const {newPurchase, completedTransfer, stripeCustomerId} =
        await ctx.prisma.$transaction(async (tx) => {
          const transfer = await tx.purchaseUserTransfer.findUnique({
            where: {id},
          })
          if (transfer?.targetUserId !== targetUserId) {
            throw new TRPCError({code: 'FORBIDDEN'})
          }

          // Claim the same INITIATED row cancellation would update. Only a winner
          // can write purchase ownership or trigger external side effects.
          const now = new Date()
          const {count} = await tx.purchaseUserTransfer.updateMany({
            where: {
              id,
              targetUserId,
              transferState: 'INITIATED',
              OR: activeAt(now),
              targetUser: {is: {email: user.email, emailVerified: {not: null}}},
            },
            data: {transferState: 'COMPLETED', completedAt: now},
          })
          if (count !== 1) throw conflict()

          const purchase = await tx.purchase.findUniqueOrThrow({
            where: {id: transfer.purchaseId},
            select: {
              merchantCharge: {select: {id: true, merchantCustomer: true}},
            },
          })
          const charge = purchase.merchantCharge
          if (charge?.merchantCustomer) {
            await tx.merchantCharge.update({
              where: {id: charge.id},
              data: {userId: targetUserId},
            })
            await tx.merchantCustomer.update({
              where: {id: charge.merchantCustomer.id},
              data: {userId: targetUserId},
            })
          }

          const newPurchase = await tx.purchase.update({
            where: {id: transfer.purchaseId, userId: transfer.sourceUserId},
            data: {userId: targetUserId},
            select: {id: true},
          })
          const completedTransfer =
            await tx.purchaseUserTransfer.findUniqueOrThrow({where: {id}})
          return {
            newPurchase,
            completedTransfer,
            stripeCustomerId: charge?.merchantCustomer?.identifier,
          }
        })

      // A failed notification or Stripe sync must not present a committed transfer
      // as failed. Keep both effects outside the transaction and report failures.
      const afterCommit: Promise<unknown>[] = []
      if (stripeCustomerId) {
        afterCommit.push(
          (async () => {
            const customer = await stripe.customers.retrieve(stripeCustomerId)
            await stripe.customers.update(stripeCustomerId, {
              email: user.email,
              name:
                user.name ||
                ('name' in customer && customer.name) ||
                user.email,
            })
          })().catch(() =>
            console.error('purchase_transfer_stripe_sync_failed', {
              transferId: id,
            }),
          ),
        )
      }
      if (process.env.INNGEST_EVENT_KEY) {
        const inngest = new Inngest({
          id:
            process.env.INNGEST_APP_NAME ||
            process.env.NEXT_PUBLIC_SITE_TITLE ||
            'Purchase Transfer',
          eventKey: process.env.INNGEST_EVENT_KEY,
        })
        afterCommit.push(
          inngest
            .send({
              name: PURCHASE_TRANSFERRED_EVENT,
              data: {
                purchaseId: newPurchase.id,
                sourceUserId: completedTransfer.sourceUserId,
                targetUserId,
              },
              user: {id: user.id, email: user.email},
            })
            .catch(() =>
              console.error('purchase_transfer_event_failed', {transferId: id}),
            ),
        )
      }
      await Promise.all(afterCommit)

      return {newPurchase, completedTransfer}
    }),
  byId: publicProcedure
    .input(
      z.object({
        id: z.string(),
      }),
    )
    .query(async ({ctx, input}) => {
      const {getPurchaseUserTransferById} = getSdk()
      return await getPurchaseUserTransferById({
        id: input.id,
      })
    }),
  forPurchaseId: publicProcedure
    .input(z.object({id: z.string().min(1)}))
    .query(async ({ctx, input}) => {
      const sourceUserId = await requireActor(ctx.req)
      return ctx.prisma.purchaseUserTransfer.findMany({
        where: {
          sourceUserId,
          purchaseId: input.id,
          expiresAt: {
            gte: new Date(),
          },
        },
      })
    }),
})

function defaultHtml(
  {url, host, email, expires}: HTMLEmailParams,
  theme: Theme,
) {
  // Insert invisible space into domains and email address to prevent both the
  // email address and the domain from being turned into a hyperlink by email
  // clients like Outlook and Apple mail, as this is confusing because it seems
  // like they are supposed to click on their email address to sign in.
  const escapedEmail = `${email.replace(/\./g, '&#8203;.')}`
  const escapedHost = `${host.replace(/\./g, '&#8203;.')}`

  // Some simple styling options
  const backgroundColor = '#F9FAFB'
  const textColor = '#3E3A38'
  const mainBackgroundColor = '#ffffff'
  const buttonBackgroundColor = theme ? theme.brandColor : '#F9FAFB'
  const buttonTextColor = '#ffffff'

  // use datefns to format the expiration date with Pacific timezone
  const formattedExpires = expires ? format(expires, 'PPPPppp') : null

  let expiresText = `        <mj-text color='${textColor}' align='center'  padding='30px 90px 10px 90px'>
          The link is valid for 24 hours or until it is used once. You will stay logged in for 60 days. <a href='${process.env.NEXT_PUBLIC_URL}/login' target='_blank'>Click here to request another link</a>.
        </mj-text>`

  if (formattedExpires) {
    expiresText = `        <mj-text color='${textColor}' align='center'  padding='30px 90px 10px 90px'>
          This link is valid until ${formattedExpires}.
        </mj-text>`
  }

  const {html} = mjml2html(`
<mjml>
  <mj-head>
    <mj-font name='Inter' href='https://fonts.googleapis.com/css2?family=Inter:wght@400;600' />
    <mj-attributes>
      <mj-all font-family='Inter, Helvetica, sans-serif' line-height='1.5' />
    </mj-attributes>
    <mj-raw>
      <meta name='color-scheme' content='light' />
      <meta name='supported-color-schemes' content='light' />
    </mj-raw>
  </mj-head>
  <mj-body background-color='${backgroundColor}'>
    ${
      theme?.logo &&
      `<mj-section padding='10px 0 10px 0'>
          <mj-column background-color='${backgroundColor}'>
            <mj-image alt='${process.env.NEXT_PUBLIC_SITE_TITLE}' width='180px' src='${theme.logo}' />
          </mj-column>
        </mj-section>`
    }
    <mj-section padding-top='0'>
      <mj-column background-color='${mainBackgroundColor}' padding='16px 10px'>
        <mj-text font-size='18px' color='${textColor}' align='center' padding-bottom='20px'>
          Accept your license <strong color='${textColor}'>${escapedEmail}</strong> for ${
    process.env.NEXT_PUBLIC_SITE_TITLE
  }.
        </mj-text>
        <mj-button href='${url}' background-color='${buttonBackgroundColor}' color='${buttonTextColor}' target='_blank' border-radius='6px' font-size='18px' font-weight='bold'>
          Accept License
        </mj-button>

        ${expiresText}
        <mj-text color='${textColor}' align='center' padding='10px 90px 10px 90px'>
          If you need additional help, reply!
        </mj-text>
        <mj-text color='gray' align='center' padding-top='40px'>
          If this email is unexpected you can safely ignore it.
        </mj-text>
    </mj-section>
  </mj-body>
</mjml>
`)

  return html
}

// Email Text body (fallback for email clients that don't render HTML, e.g. feature phones)
function defaultText({url, host, expires}: TextEmailParams) {
  const formattedExpires = expires ? format(expires, 'PPPPppp') : null

  return `Log in to ${host}\n${url}\n\nexpires at ${formattedExpires}`
}
