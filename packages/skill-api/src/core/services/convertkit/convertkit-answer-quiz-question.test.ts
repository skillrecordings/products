import {saveSubscriberFields} from '@skillrecordings/convertkit-sdk'
import {convertkitAnswerQuizQuestion} from './convertkit-answer-quiz-question'

jest.mock('@skillrecordings/convertkit-sdk', () => ({
  saveSubscriberFields: jest.fn(),
  subscribeToTag: jest.fn(),
}))
jest.mock('./session-subscriber', () => ({
  getSessionSubscriber: jest.fn(async () => ({id: 12})),
}))

it.each([
  [true, {status: 200, body: {success: true}}],
  [false, {status: 200}],
])('when Kit saved the answer is %s', async (saved, response) => {
  jest.mocked(saveSubscriberFields).mockResolvedValue(saved)
  const body = {survey: {id: 'Color', answer: 'blue'}}
  const params: any = {req: {body}, token: null}
  await expect(convertkitAnswerQuizQuestion({params})).resolves.toEqual(
    response,
  )
  expect(saveSubscriberFields).toHaveBeenCalledWith({id: 12}, {color: 'blue'})
})
