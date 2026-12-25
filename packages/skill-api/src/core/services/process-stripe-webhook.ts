import {SkillRecordingsHandlerParams} from '../types'
import {hasSkillSecret} from './skill-secret'
import {IncomingRequest, OutgoingResponse} from '../index'
import {
  FoldedEmailCollisionError,
  UpgradeNotSavedError,
  getSdk,
  prisma,
  type Purchase,
} from '@skillrecordings/database'
import {
  recordNewPurchase,
  NO_ASSOCIATED_PRODUCT,
  StripeProvider,
  defaultPaymentOptions,
} from '@skillrecordings/commerce-server'
import {buffer} from 'micro'
import {postSaleToSlack, sendServerEmail} from '../../server' // TODO: add import path helper to tsconfig
import {alertUnfulfilledPurchase} from '../../server/alert-unfulfilled-purchase'
import type {PaymentOptions} from '@skillrecordings/commerce-server'
import {convertkitTagPurchase} from './convertkit'
import {Inngest} from 'inngest'
import {
  CHARGE_REFUNDED_EVENT,
  NEW_PURCHASE_CREATED_EVENT,
  NewPurchaseCreated,
  PURCHASE_TAGGING_FAILED_EVENT,
  STRIPE_CHECKOUT_COMPLETED_EVENT,
  STRIPE_WEBHOOK_RECEIVED_EVENT,
} from '@skillrecordings/inngest'
import {
  defaultContext as defaultStripeContext,
  Stripe,
} from '@skillrecordings/stripe-sdk'
import {z} from 'zod'
import nodeFetch, {Headers} from 'node-fetch'

const {stripe: defaultStripe} = defaultStripeContext

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET

const METADATA_MISSING_SITE_NAME = 'metadata-missing-site-name'

// type PaymentOptions = {stripeCtx: {stripe: Stripe}}

const getStripeClient = (paymentOptions: PaymentOptions | undefined) => {
  return paymentOptions?.providers.stripe?.paymentClient
}

const constructFallbackStripePaymentOptions = (
  stripe: Stripe,
): PaymentOptions => {
  return defaultPaymentOptions({
    stripeProvider: StripeProvider({defaultStripeClient: stripe}),
  })
}

function acknowledgeUnassociatedProduct(
  error: unknown,
): OutgoingResponse | undefined {
  if (!(error instanceof Error) || error.message !== NO_ASSOCIATED_PRODUCT) {
    return
  }

  console.error(NO_ASSOCIATED_PRODUCT, {errorName: error.name})
  return {status: 200, body: 'not handled'}
}

export async function receiveInternalStripeWebhooks({
  params,
  paymentOptions,
}: {
  params: SkillRecordingsHandlerParams
  paymentOptions: PaymentOptions | undefined
}): Promise<OutgoingResponse> {
  try {
    const {
      req,
      options: {nextAuthOptions},
    } = params

    if (!hasSkillSecret(req.headers['x-skill-secret'])) {
      return {
        status: 401,
        body: {
          error: 'Unauthorized',
        },
      }
    }

    const _paymentOptions =
      paymentOptions || constructFallbackStripePaymentOptions(defaultStripe)

    const event = req.body.event

    console.log('internal event', event.data.object.object)

    return await processStripeWebhook(event, {
      nextAuthOptions,
      paymentOptions: _paymentOptions,
    })
  } catch (error: any) {
    const acknowledgement = acknowledgeUnassociatedProduct(error)
    if (acknowledgement) return acknowledgement

    console.error('Internal Stripe webhook processing failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    })
    return {
      status: 500,
      body: {error: true, message: error.message},
    }
  }
}

const determineEventProcessor = (siteName: string) => {
  if (siteName === 'testing-javascript') {
    const internalStripeWebhookEndpoint = z
      .string()
      .parse(process.env.TESTING_JAVASCRIPT_INTERNAL_STRIPE_URL)
    const skillSecret = z
      .string({
        required_error: 'TJS_SKILL_SECRET must be set in this environment',
      })
      .parse(process.env.TJS_SKILL_SECRET)

    return {
      handler: 'testing-javascript' as const,
      details: {
        skillSecret,
        webhookEndpoint: internalStripeWebhookEndpoint,
      },
    }
  } else if (siteName === 'epic-react') {
    const internalStripeWebhookEndpoint = z
      .string({
        description:
          'The internal stripe webhook endpoint for the Epic React site',
      })
      .parse(process.env.EPIC_REACT_INTERNAL_STRIPE_URL)
    const skillSecret = z
      .string({
        required_error: 'ER_SKILL_SECRET must be set in this environment',
        description: 'The skill secret for the Epic React site',
      })
      .parse(process.env.ER_SKILL_SECRET)

    return {
      handler: 'epic-react' as const,
      details: {
        skillSecret,
        webhookEndpoint: internalStripeWebhookEndpoint,
      },
    }
  } else {
    return {
      handler: 'self' as const,
    }
  }
}

export async function receiveStripeWebhooks({
  params,
  paymentOptions,
}: {
  params: SkillRecordingsHandlerParams
  paymentOptions: PaymentOptions | undefined
}): Promise<OutgoingResponse> {
  try {
    const {
      req,
      options: {nextAuthOptions, onPurchase},
      rawReq,
    } = params
    if (!rawReq) {
      return {
        status: 500,
        body: `no raw request found for stripe verification, check bodyParser config!`,
      }
    }

    const _paymentOptions =
      paymentOptions || constructFallbackStripePaymentOptions(defaultStripe)
    const stripe = getStripeClient(paymentOptions) || defaultStripe

    if (!stripe) {
      throw new Error('Stripe client is missing')
    }

    const buf = await buffer(rawReq)
    const sig = req.headers['stripe-signature']

    let event: any

    try {
      event = stripe.webhooks.constructEvent(buf, sig as string, webhookSecret)

      if (process.env.INNGEST_EVENT_KEY) {
        console.log('sending inngest webhook received event')
        const inngest = new Inngest({
          id:
            process.env.INNGEST_APP_NAME ||
            process.env.NEXT_PUBLIC_SITE_TITLE ||
            'Stripe Handler',
          eventKey: process.env.INNGEST_EVENT_KEY,
        })
        await inngest.send({
          name: STRIPE_WEBHOOK_RECEIVED_EVENT,
          data: event,
        })
      }

      console.log('checkout metadata', event.data.object.metadata)

      let targetSiteName = process.env.NEXT_PUBLIC_APP_NAME

      if (event.data.object.metadata) {
        const parsedMetadata = z
          .object({
            siteName: z
              .string()
              .default(METADATA_MISSING_SITE_NAME)
              .describe('The site name of the target site'),
          })
          .describe('The metadata of the checkout event')
          .safeParse(event.data.object.metadata)

        if (parsedMetadata.success) {
          targetSiteName = parsedMetadata.data.siteName
        } else {
          console.error('Error parsing checkout metadata', parsedMetadata.error)
        }
      }

      const {handler, details} = determineEventProcessor(targetSiteName)

      if (handler !== 'self') {
        const {skillSecret, webhookEndpoint} = details

        const payloadString = JSON.stringify({event})
        const contentLength = Buffer.byteLength(payloadString, 'utf8')

        const headers = new Headers({
          'Content-Type': 'application/json',
          'x-skill-secret': skillSecret,
          'Content-Length': contentLength.toString(),
        })

        const response = await nodeFetch(webhookEndpoint, {
          method: 'POST',
          headers,
          body: payloadString,
        })

        // Preserve the legacy acknowledgement for 4xx; retry receiver failures.
        if (response.status >= 500) {
          console.error('Forwarded Stripe webhook failed', {
            handler,
            eventId: event.id,
            status: response.status,
          })
          return {status: 502, body: 'Forwarded Stripe webhook failed'}
        }

        return {status: 200, body: `handled by ${handler}`}
      } else {
        return await processStripeWebhook(event, {
          nextAuthOptions,
          paymentOptions: _paymentOptions,
          onPurchase,
        })
      }
    } catch (err: any) {
      const acknowledgement = acknowledgeUnassociatedProduct(err)
      if (acknowledgement) return acknowledgement

      console.error(err)
      return {
        status: 400,
        body: `Webhook Error: ${err.message}`,
      }
    }
  } catch (error: any) {
    console.error(error)
    return {
      status: 500,
      body: {error: true, message: error.message},
    }
  }
}

const skipCourseBuilderCheckoutSessions = () =>
  process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS?.trim().toLowerCase() ===
  'true'

/**
 * True when a checkout session was created by the Course Builder app that is
 * replacing this site, and this deployment is set to leave those to it.
 *
 * Course Builder stamps `metadata.cbPricingContract` on every checkout
 * session it creates (and on the payment intent, whose charges carry the
 * same metadata); sessions created by skill-api never carry it. Opt in per
 * deployment with `SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS=true`.
 */
export const isCourseBuilderCheckoutSession = (checkoutSession: {
  metadata?: Record<string, string> | null
}) =>
  skipCourseBuilderCheckoutSessions() &&
  Boolean(checkoutSession?.metadata?.cbPricingContract)

const NO_PURCHASE_FOUND_FOR_CHARGE = 'no-purchase-found-for-charge'

type NextAuthOptions =
  SkillRecordingsHandlerParams['options']['nextAuthOptions']

/** How long Stripe's answer may wait for Kit. After that a job takes over. */
const TAG_TIMEOUT_MS = 10_000
/** How long Stripe's answer may wait for the retry event to be taken. */
const TAG_RETRY_EVENT_TIMEOUT_MS = 3_000

/**
 * A sale older than this was sent before. A slow first delivery may count as
 * one too, and only gets its tag from the job.
 */
const NEW_SALE_MS = 60_000

const withTimeLimit = async <T>(promise: Promise<T>, limit: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`No answer in ${limit / 1000} seconds`)),
      limit,
    )
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Asks the site's own job for the tag. Never throws. */
const tagPurchaseInJob = async (purchaseId: string) => {
  if (!process.env.INNGEST_EVENT_KEY) return
  try {
    const inngest = new Inngest({
      id:
        process.env.INNGEST_APP_NAME ||
        process.env.NEXT_PUBLIC_SITE_TITLE ||
        'Stripe Handler',
      eventKey: process.env.INNGEST_EVENT_KEY,
    })
    await withTimeLimit(
      inngest.send({name: PURCHASE_TAGGING_FAILED_EVENT, data: {purchaseId}}),
      TAG_RETRY_EVENT_TIMEOUT_MS,
    )
  } catch (error) {
    console.error('Could not ask for the Kit tag again', {purchaseId, error})
  }
}

/**
 * Never throws. Stripe would send the whole event again, and with it the
 * buyer's email, the Slack post and every purchase job. The site's own job
 * tries the tag again instead.
 */
const tagPurchase = async (email: string, purchase: Purchase) => {
  const purchaseId = purchase.id
  // Stripe sends a sale again for days when an answer went wrong. By then it
  // may be refunded or moved, or the buyer erased. The job checks all that.
  if (Date.now() - purchase.createdAt.getTime() > NEW_SALE_MS) {
    console.log('Kit purchase tag left to the job', {purchaseId})
    return tagPurchaseInJob(purchaseId)
  }
  try {
    const result = await withTimeLimit(
      convertkitTagPurchase(email, purchase),
      TAG_TIMEOUT_MS,
    )
    console.log('Kit purchase tag', {purchaseId, ...result})
  } catch (error) {
    console.error('Could not tag the purchase in Kit', {purchaseId, error})
    await tagPurchaseInJob(purchaseId)
  }
}

export const processStripeWebhook = async (
  event: any,
  options: {
    nextAuthOptions: NextAuthOptions
    paymentOptions: PaymentOptions
    onPurchase?: (purchaseId: string) => any
  },
) => {
  const {paymentOptions, nextAuthOptions, onPurchase} = options

  const stripeProvider = paymentOptions.providers.stripe

  if (!stripeProvider) {
    throw new Error(
      'Stripe Provider must be configured to process Stripe webhooks',
    )
  }

  const eventType: string = event.type
  const stripeIdentifier: string = event.data.object.id
  const eventObject = event.data.object

  const {
    updatePurchaseStatusForCharge,
    getUpgradedPurchaseIds,
    getPurchaseForStripeCharge,
    findOrCreateUser,
    transferPurchasesToNewUser,
  } = getSdk()

  if (
    eventType === 'checkout.session.completed' &&
    isCourseBuilderCheckoutSession(eventObject)
  ) {
    // The Course Builder app created this session and records it through
    // its own webhook endpoint. Both apps resolve the same Stripe products,
    // so recording it here too would create a second purchase for one charge.
    console.log('skipping Course Builder checkout session', {
      checkoutSessionId: stripeIdentifier,
      eventId: event.id,
      cbPricingContract: eventObject.metadata?.cbPricingContract,
      siteName: eventObject.metadata?.siteName,
    })
    return {
      status: 200,
      body: 'not handled: course-builder session',
    }
  } else if (eventType === 'checkout.session.completed') {
    // Keep the same Stripe buyer and product snapshot that fulfilment used.
    let info: ReturnType<typeof stripeProvider.getPurchaseInfo> | undefined
    const getPurchaseInfo: typeof stripeProvider.getPurchaseInfo = (id) =>
      (info ??= stripeProvider.getPurchaseInfo(id))

    let recorded: Awaited<ReturnType<typeof recordNewPurchase>>
    try {
      recorded = await recordNewPurchase(stripeIdentifier, {
        paymentProvider: {...stripeProvider, getPurchaseInfo},
      })
    } catch (error) {
      const paymentStatus = eventObject.payment_status
      if (
        !(
          error instanceof FoldedEmailCollisionError ||
          error instanceof UpgradeNotSavedError
        ) ||
        paymentStatus === 'unpaid'
      )
        throw error

      const upgradeNotSaved =
        error instanceof UpgradeNotSavedError
          ? {
              productId: error.productId,
              upgradedFromPurchaseId: error.upgradedFromPurchaseId,
            }
          : undefined
      if (upgradeNotSaved) {
        console.error('Paid upgrade not saved: refund this payment', {
          checkoutSessionId: stripeIdentifier,
          ...upgradeNotSaved,
          eventId: event.id,
        })
      }

      const {email, productIdentifier} = await getPurchaseInfo(stripeIdentifier)
      if (!email) throw error

      // Send before acknowledging. Stripe redelivery is at-least-once, and
      // Postmark has no idempotency key. The event ID identifies duplicates.
      await alertUnfulfilledPurchase({
        site: process.env.NEXT_PUBLIC_APP_NAME,
        stripeEventId: event.id,
        checkoutSessionId: stripeIdentifier,
        buyerEmail: email,
        productId: productIdentifier,
        livemode: event.livemode,
        paymentStatus,
        alreadyUpgradedPurchaseId: upgradeNotSaved?.upgradedFromPurchaseId,
      })
      if (upgradeNotSaved)
        return {status: 200, body: {refused: true, alerted: true}}
      console.error('Paid purchase refused; support alerted', {
        errorName: error.name,
        eventId: event.id,
      })
      return {status: 200, body: {refused: true, alerted: true}}
    }

    const {user, purchase, purchaseInfo} = recorded

    if (!user) throw new Error('no-user-created')

    const email = user.email as string

    // TODO: Send different email type for upgrades

    if (process.env.INNGEST_EVENT_KEY) {
      const inngest = new Inngest({
        id:
          process.env.INNGEST_APP_NAME ||
          process.env.NEXT_PUBLIC_SITE_TITLE ||
          'Stripe Handler',
        eventKey: process.env.INNGEST_EVENT_KEY,
      })
      console.log('sending inngest event')
      await inngest.send({
        name: NEW_PURCHASE_CREATED_EVENT,
        data: {
          purchaseId: purchase.id,
          checkoutSessionId: stripeIdentifier,
          productId: purchase.productId,
        },
        user,
      })
      await inngest.send({
        name: STRIPE_CHECKOUT_COMPLETED_EVENT,
        user,
        data: {
          purchaseId: purchase.id,
          quantity: purchaseInfo.quantity,
          productId: purchase.productId,
          created: purchase.createdAt.getTime(),
        },
      })
    }

    if (onPurchase) {
      await onPurchase(purchase.id).catch((e: any) => {
        console.error('Error calling onPurchase', e)
        return null
      })
    }

    if (nextAuthOptions) {
      await sendServerEmail({
        email,
        callbackUrl: `${process.env.NEXT_PUBLIC_URL}/welcome?purchaseId=${purchase.id}&provider=stripe`,
        nextAuthOptions,
        type: 'purchase',
      })
    } else {
      console.warn('⛔️ not sending email: no nextAuthOptions found')
    }

    if (process.env.SKIP_CK_TAGGING !== 'true') {
      await tagPurchase(email, purchase)
    } else {
      console.log('SKIPPING CONVERTKIT TAGGING')
    }

    if (process.env.SLACK_ANNOUNCE_CHANNEL_ID) {
      await postSaleToSlack(purchaseInfo, purchase)
    }

    return {
      status: 200,
      body: 'success!',
    }
  } else if (eventType === 'charge.refunded') {
    const chargeId = stripeIdentifier
    try {
      await updatePurchaseStatusForCharge(chargeId, 'Refunded')
    } catch (error: any) {
      // Course Builder records its own charges, so this app has no purchase
      // for them. Answer 200 rather than letting Stripe retry for days.
      // A charge this app does know about is still updated above.
      if (
        String(error?.message).startsWith(NO_PURCHASE_FOUND_FOR_CHARGE) &&
        isCourseBuilderCheckoutSession(eventObject)
      ) {
        console.log('skipping refund of Course Builder charge', {
          chargeId,
          eventId: event.id,
          cbPricingContract: eventObject.metadata?.cbPricingContract,
        })
        return {
          status: 200,
          body: 'not handled: course-builder charge',
        }
      }
      // The refund of a paid upgrade that couldn't be saved, so there is no
      // purchase to update. Look for one again last: it may have been saved
      // since, and then Stripe must send this refund again.
      const upgradedFrom = eventObject.metadata?.upgradedFromPurchaseId
      if (
        String(error?.message).startsWith(NO_PURCHASE_FOUND_FOR_CHARGE) &&
        upgradedFrom &&
        (await getUpgradedPurchaseIds([upgradedFrom])).length > 0 &&
        !(await getPurchaseForStripeCharge(chargeId))
      ) {
        return {status: 200, body: 'not handled: upgrade was never saved'}
      }
      throw error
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
        name: CHARGE_REFUNDED_EVENT,
        data: {
          chargeId,
        },
      })
    }

    return {
      status: 200,
      body: 'success!',
    }
  } else if (eventType === 'charge.dispute.created') {
    const parsed = z
      .object({
        charge: z.union([z.string().min(1), z.object({id: z.string().min(1)})]),
      })
      .safeParse(eventObject)
    if (!parsed.success) {
      console.warn('stripe_dispute_missing_charge', {
        eventId: event.id,
        disputeId: stripeIdentifier,
      })
      return {
        status: 200,
        body: 'not handled: dispute missing charge',
      }
    }

    const {charge} = parsed.data
    const chargeId = typeof charge === 'string' ? charge : charge.id
    await updatePurchaseStatusForCharge(chargeId, 'Disputed')
    return {
      status: 200,
      body: 'success!',
    }
  } else if (eventType === 'customer.updated') {
    const merchantCustomer = await prisma.merchantCustomer.findFirst({
      where: {
        identifier: stripeIdentifier,
      },
      include: {
        user: true,
      },
    })

    const currentUser = merchantCustomer?.user

    if (currentUser) {
      const {email: targetEmail, name} = z
        .object({
          email: z.string(),
          name: z.string().optional(),
        })
        .parse(eventObject)

      const {previous_attributes} = z
        .object({
          previous_attributes: z
            .object({email: z.string().optional()})
            .optional(),
        })
        .parse(event.data)

      const previousEmail = previous_attributes?.email

      const transferringToDifferentUser = previousEmail
        ? targetEmail.toLowerCase() !== previousEmail.toLowerCase()
        : false

      const {user: fromUser} = previousEmail
        ? await findOrCreateUser(previousEmail)
        : {user: null}
      const {user: updateUser} = await findOrCreateUser(targetEmail, name)

      transferringToDifferentUser &&
        fromUser &&
        (await transferPurchasesToNewUser({
          fromUserId: fromUser.id,
          userId: updateUser.id,
        }))

      if (transferringToDifferentUser && nextAuthOptions) {
        await sendServerEmail({
          email: targetEmail,
          callbackUrl: `${process.env.NEXTAUTH_URL}`,
          nextAuthOptions,
        })
      }
    } else {
      console.log(`no user found for customer ${stripeIdentifier}`)
    }

    return {
      status: 200,
      body: 'success!',
    }
  } else {
    return {
      status: 200,
      body: 'not handled',
    }
  }
}
