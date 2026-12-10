import {checkBotId} from 'botid/server'
import type {IncomingHttpHeaders} from 'node:http'
import {z} from 'zod'
import type {OutgoingResponse} from '../../index'

const emailAddress = z.string().trim().max(254).email()
const retry = 'We couldn’t verify your signup. Try again.'

type Refusal = 'invalid-input' | 'not-verified' | 'verification-unavailable'

function refuse(reason: Refusal, status: number, message: string) {
  console.warn('subscribe_refused', {reason})
  return {
    ok: false as const,
    response: {
      status,
      headers: [{key: 'Cache-Control', value: 'private, no-store'}],
      body: {
        code: reason === 'invalid-input' ? reason : 'verification-failed',
        message,
      },
    } satisfies OutgoingResponse,
  }
}

export async function verifyPublicSubscribe(
  email: unknown,
  headers: IncomingHttpHeaders,
) {
  const parsed = emailAddress.safeParse(email)
  if (!parsed.success)
    return refuse('invalid-input', 400, 'Enter a valid email address.')

  try {
    const result = await checkBotId({
      advancedOptions: {headers, checkLevel: 'basic'},
    })
    if (
      !result.isHuman ||
      result.isBot ||
      result.isVerifiedBot ||
      result.bypassed
    ) {
      return refuse('not-verified', 403, retry)
    }
  } catch {
    return refuse('verification-unavailable', 503, retry)
  }
  return {ok: true as const, email: parsed.data}
}
