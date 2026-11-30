import type {FeedbackContext} from '../core/types'

export type SendFeedbackOptions = {
  text: string
  context: FeedbackContext
  email?: string
}
type FeedbackResult = {ok: true; error?: never} | {error: true; message: string}

export async function sendFeedback(
  options: SendFeedbackOptions,
): Promise<FeedbackResult> {
  try {
    const response = await fetch('/api/skill/send-feedback', {
      method: 'post',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(options),
    })
    const body: unknown = await response.json().catch(() => undefined)
    if (body && typeof body === 'object') {
      if (
        'error' in body &&
        body.error === true &&
        'message' in body &&
        typeof body.message === 'string'
      ) {
        return {error: true, message: body.message}
      }
      if (response.ok) return {ok: true}
    }
  } catch {
    // Keep the form usable when fetch fails before there is an HTTP response.
  }
  return {
    error: true,
    message: 'Feedback could not be sent. Please try again later.',
  }
}
