import {SkillRecordingsHandlerParams} from '../../types'
import {OutgoingResponse} from '../../index'
import {
  fetchSubscriber,
  subscribeToEndpoint,
  createSubscriberCookie,
  setConvertkitSubscriberFields,
} from '@skillrecordings/convertkit-sdk'

export async function subscribeToConvertkit({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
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
      if (tag) {
        return `/tags/${tag}/subscribe`
      }
      if (sequence) {
        return `/sequences/${sequence}/subscribe`
      }
      return `/forms/${form}/subscribe`
    }
    const subscriber = await subscribeToEndpoint(getEndpoint(), {
      email,
      first_name,
      fields,
    })

    if (!Number.isSafeInteger(subscriber?.id) || subscriber.id <= 0) {
      return {status: 200}
    }
    if (fields) {
      try {
        const fullSubscriber = await fetchSubscriber(subscriber.id)
        await setConvertkitSubscriberFields(fullSubscriber, fields)
      } catch {
        // The signup already succeeded; do not lose its subscription marker.
        console.warn('Kit subscriber fields could not be updated after signup')
      }
    }

    const cookie = createSubscriberCookie()
    return {
      status: 200,
      body: {id: subscriber.id, email_address: email, first_name},
      cookies: cookie ? [cookie] : [],
    }
  } catch (error) {
    console.log('CK Error', error)
    return {
      status: 200,
    }
  }
}
