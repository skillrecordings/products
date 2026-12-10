import {SkillRecordingsHandlerParams} from '../../types'
import {OutgoingResponse} from '../../index'
import {
  fetchSubscriber,
  subscribeToEndpoint,
  createSubscriberCookie,
  hasActiveConvertkitSubscription,
  setConvertkitSubscriberFields,
} from '@skillrecordings/convertkit-sdk'
import {z} from 'zod'
import {verifyPublicSubscribe} from './verify-public-subscribe'

const tutorialAccessInput = z.object({
  email: z.string().trim().max(254).email(),
  first_name: z.string().max(100).optional(),
})

export async function subscribeForTutorialAccess({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
  const input = tutorialAccessInput.safeParse(params.req.body)
  if (!input.success) return {status: 400}

  const cookie = createSubscriberCookie()
  if (!cookie) return {status: 503}

  try {
    const active = await hasActiveConvertkitSubscription(input.data.email)
    if (!active) {
      const form = process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM
      if (!form) return {status: 503}
      const subscriber = await subscribeToEndpoint(
        `/forms/${form}/subscribe`,
        input.data,
      )
      if (!Number.isSafeInteger(subscriber?.id) || subscriber.id <= 0) {
        return {status: 503}
      }
    }

    // Acknowledging signup is not confirmation. Both paths use the same body;
    // the lesson rules decide access from the cookie or a verified session.
    return {
      status: 200,
      headers: [{key: 'Cache-Control', value: 'private, no-store'}],
      body: {received: true},
      ...(active && {cookies: [cookie]}),
    }
  } catch {
    return {status: 503}
  }
}

export async function subscribeToConvertkit({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
  const verified = await verifyPublicSubscribe(
    params.req.body?.email,
    params.req.headers,
    {
      site: params.options.subscribeSite ?? 'unconfigured',
      ...(params.options.limitPublicSubscribe && {
        quota: {clientIp: params.req.clientIp},
      }),
      route:
        params.req.providerId === 'convertkit'
          ? '/api/skill/subscribe/convertkit'
          : '/api/skill/subscribe',
    },
  )
  if (!verified.ok) return verified.response

  try {
    const {
      email,
      first_name,
      fields,
      form = process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM,
      tag,
      sequence,
    } = params.req.body
    const getEndpoint = () => {
      if (tag) return `/tags/${tag}/subscribe`
      if (sequence) return `/sequences/${sequence}/subscribe`
      return `/forms/${form}/subscribe`
    }
    const subscriber = await subscribeToEndpoint(getEndpoint(), {
      email,
      first_name,
      fields,
    })

    if (!Number.isSafeInteger(subscriber?.id) || subscriber.id <= 0) {
      throw new Error('Kit did not return a subscription ID')
    }
    if (fields) {
      try {
        const fullSubscriber = await fetchSubscriber(subscriber.id)
        await setConvertkitSubscriberFields(fullSubscriber, fields)
      } catch {
        // The signup already succeeded; do not lose its signed marker.
        console.warn('Kit subscriber fields could not be updated after signup')
      }
    }

    const cookie = createSubscriberCookie()
    verified.record('kit_2xx')
    return {
      status: 200,
      body: {id: subscriber.id, email_address: email, first_name},
      cookies: cookie ? [cookie] : [],
    }
  } catch {
    verified.record('kit_error')
    // Preserve the shared route's existing empty response on Kit failure.
    return {status: 200}
  }
}
