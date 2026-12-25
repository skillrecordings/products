import {SkillRecordingsHandlerParams} from '../../types'
import {OutgoingResponse} from '../../index'
import toLower from 'lodash/toLower'
import {
  saveSubscriberFields,
  subscribeToTag,
} from '@skillrecordings/convertkit-sdk'
import {getSessionSubscriber} from './session-subscriber'

export async function convertkitAnswerQuizQuestion({
  params,
}: {
  params: SkillRecordingsHandlerParams
}): Promise<OutgoingResponse> {
  try {
    const {tagId, survey} = params.req.body
    const subscriber = await getSessionSubscriber(params.token)
    if (!subscriber) {
      return {
        status: 200,
      }
    }

    const questionId = toLower(survey.id)

    if (tagId) {
      await subscribeToTag(subscriber.email_address, tagId)
    }

    const saved = await saveSubscriberFields(subscriber, {
      [questionId]: survey.answer,
    })

    return {
      status: 200,
      ...(saved && {body: {success: true}}),
    }
  } catch (error) {
    return {
      status: 200,
    }
  }
}
