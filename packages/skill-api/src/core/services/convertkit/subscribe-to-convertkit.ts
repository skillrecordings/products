import {SkillRecordingsHandlerParams} from '../../types'
import {OutgoingResponse} from '../../index'
import {
  fetchSubscriber,
  subscribeToEndpoint,
  createSubscriberCookie,
  setConvertkitSubscriberFields,
} from '@skillrecordings/convertkit-sdk'
import {verifyPublicSubscribe} from './verify-public-subscribe'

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
      route:
        params.req.providerId === 'convertkit'
          ? '/api/skill/subscribe/convertkit'
          : '/api/skill/subscribe',
    },
  )
  if (!verified.ok) return verified.response

  try {
    const {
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
      email: verified.email,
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
      body: {id: subscriber.id, email_address: verified.email, first_name},
      cookies: cookie ? [cookie] : [],
    }
  } catch {
    verified.record('kit_error')
    return {
      status: 502,
      headers: [{key: 'Cache-Control', value: 'private, no-store'}],
      body: {message: 'Signup is temporarily unavailable. Try again.'},
    }
  }
}
