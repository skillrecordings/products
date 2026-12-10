import {SkillRecordingsHandlerParams} from '../../types'
import {OutgoingResponse} from '../../index'
import {
  fetchSubscriber,
  subscribeToEndpoint,
  getConvertkitSubscriberCookie,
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
      if (tag) {
        return `/tags/${tag}/subscribe`
      }
      if (sequence) {
        return `/sequences/${sequence}/subscribe`
      }
      return `/forms/${form}/subscribe`
    }
    const subscriber = await subscribeToEndpoint(getEndpoint(), {
      email: verified.email,
      first_name,
      fields,
    })

    const fullSubscriber = await fetchSubscriber(subscriber.id.toString())
    const fullSubscriberWithoutEmptyFields = filterNullFields(fullSubscriber)

    if (fields) {
      await setConvertkitSubscriberFields(fullSubscriber, fields)
    }

    const cookies = getConvertkitSubscriberCookie(
      fullSubscriberWithoutEmptyFields,
    )
    verified.record('kit_2xx')
    return {status: 200, body: subscriber, cookies}
  } catch {
    verified.record('kit_error')
    return {
      status: 502,
      headers: [{key: 'Cache-Control', value: 'private, no-store'}],
      body: {message: 'Signup is temporarily unavailable. Try again.'},
    }
  }
}

type Subscriber = Record<string, any>

function filterNullFields(obj: Subscriber): Subscriber {
  const filteredObj: Subscriber = {}

  for (const key in obj) {
    if (obj[key] !== null) {
      if (typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
        filteredObj[key] = filterNullFields(obj[key] as Subscriber) // Recursively filter nested objects
      } else {
        filteredObj[key] = obj[key]
      }
    }
  }

  return filteredObj
}
