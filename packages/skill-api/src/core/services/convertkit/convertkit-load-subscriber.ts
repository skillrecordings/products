import type {SkillRecordingsHandlerParams} from '../../types'
import type {OutgoingResponse} from '../../index'
import {getSessionSubscriber} from './session-subscriber'
import {
  hasSignedSubscriberCookie,
  subscriberCookieName,
} from '@skillrecordings/convertkit-sdk'

export async function convertkitLoadSubscriber({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
  const signed = hasSignedSubscriberCookie(
    params.req.cookies?.[subscriberCookieName],
  )
  const response: OutgoingResponse = {
    status: 200,
    body: {subscribed: signed},
    headers: [{key: 'Cache-Control', value: 'private, no-store'}],
  }
  // Only the verified session can select a private subscriber record.
  try {
    const subscriber = await getSessionSubscriber(params.token)
    if (subscriber) response.body = {subscribed: true, subscriber}
  } catch {
    // Keep the harmless local state if Kit is unavailable.
  }
  return response
}
