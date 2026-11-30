import {Response} from 'node-fetch'
import {sendFeedback} from '../send-feedback'

const feedback = {
  email: 'guest@example.com',
  text: 'Hello',
  context: {location: 'contact'},
}
const fetch = jest.fn()
const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {status})

beforeEach(() => {
  fetch.mockReset()
  Object.defineProperty(globalThis, 'fetch', {value: fetch, configurable: true})
})
afterEach(() => {
  if (originalFetch) Object.defineProperty(globalThis, 'fetch', originalFetch)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

it('keeps the form success contract on HTTP 200', async () => {
  fetch.mockResolvedValueOnce(jsonResponse({ok: true}, 200))
  const result = await sendFeedback(feedback)
  expect(result.error).toBeFalsy()
  expect(fetch).toHaveBeenCalledWith(
    '/api/skill/send-feedback',
    expect.objectContaining({body: JSON.stringify(feedback)}),
  )
})

it.each([
  [403, 'Sign in to send feedback.'],
  [429, 'Too many messages. Wait a few minutes and try again.'],
])('gives the forms readable feedback on HTTP %i', async (status, message) => {
  fetch.mockResolvedValueOnce(jsonResponse({error: true, message}, status))
  expect(await sendFeedback(feedback)).toEqual({error: true, message})
})

it('does not mistake a legacy error or non-JSON response for success', async () => {
  fetch
    .mockResolvedValueOnce(jsonResponse('Error', 403))
    .mockResolvedValueOnce(new Response('upstream unavailable', {status: 503}))
    .mockRejectedValueOnce(new TypeError('offline'))
  for (let request = 0; request < 3; request++) {
    expect(await sendFeedback(feedback)).toMatchObject({
      error: true,
      message: expect.any(String),
    })
  }
})
