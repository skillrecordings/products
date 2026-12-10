import {checkBotId} from 'botid/server'
import type {IncomingHttpHeaders} from 'node:http'
import {z} from 'zod'
import type {OutgoingResponse} from '../../index'

const emailAddress = z.string().trim().max(254).email()
const retry = 'We couldn’t verify your signup. Try again.'
const deadlineMs = 1500
const timedOut = Symbol('BotID deadline')

async function checkWithinDeadline(headers: IncomingHttpHeaders) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      checkBotId({advancedOptions: {headers, checkLevel: 'basic'}}),
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), deadlineMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

type Refusal =
  | 'invalid-input'
  | 'not-verified'
  | 'verification-unavailable'
  | 'rate-limited'
  | 'quota-unavailable'
type SubscribeRoute =
  | '/api/skill/subscribe'
  | '/api/skill/subscribe/convertkit'
  | '/api/subscribe-email-course'
type Outcome = 'kit_2xx' | 'kit_error' | 'preview_no_send'

function refuse(
  reason: Refusal,
  status: number,
  message: string,
  retryAfter?: number,
) {
  console.warn('subscribe_refused', {reason})
  return {
    ok: false as const,
    response: {
      status,
      headers: [
        {key: 'Cache-Control', value: 'private, no-store'},
        ...(retryAfter
          ? [{key: 'Retry-After', value: String(retryAfter)}]
          : []),
      ],
      body: {
        code:
          reason === 'invalid-input' || reason === 'rate-limited'
            ? reason
            : 'verification-failed',
        message,
      },
    } satisfies OutgoingResponse,
  }
}

export async function verifyPublicSubscribe(
  email: unknown,
  headers: IncomingHttpHeaders,
  context: {site: string; route: SubscribeRoute; quota?: {clientIp?: string}},
) {
  const observe = process.env.BOTID_SUBSCRIBE_MODE !== 'enforce'
  let verdict: {
    isBot: boolean
    isHuman: boolean
    isVerifiedBot: boolean
    bypassed: boolean
  } | null = null
  let check: 'skipped' | 'ok' | 'error' | 'timeout' = 'skipped'
  function record(outcome: Outcome) {
    if (!observe) {
      if (outcome === 'kit_error')
        console.warn('subscribe_delivery_failed', {reason: 'kit_error'})
      return
    }
    const country =
      process.env.VERCEL === '1' ? headers['x-vercel-ip-country'] : null
    const agent = headers['user-agent']
    const browserLike =
      typeof agent === 'string' &&
      agent.startsWith('Mozilla/5.0 (') &&
      /\b(?:Firefox|Chrome|Version)\/\d+/.test(agent) &&
      !/Headless|bot\b/i.test(agent)
    console.info(
      'botid.subscribe ' +
        JSON.stringify({
          event: 'subscribe_botid_observed',
          site: context.site,
          route: context.route,
          isBot: verdict?.isBot ?? null,
          isHuman: verdict?.isHuman ?? null,
          isVerifiedBot: verdict?.isVerifiedBot ?? null,
          bypassed: verdict?.bypassed ?? null,
          check,
          verdict:
            check !== 'ok'
              ? check
              : verdict?.bypassed
              ? 'bypassed'
              : verdict?.isBot || verdict?.isVerifiedBot
              ? 'bot'
              : verdict?.isHuman
              ? 'human'
              : 'not-human',
          outcome,
          country:
            typeof country === 'string' && /^[A-Z]{2}$/.test(country)
              ? country
              : null,
          browserLike,
        }),
    )
  }

  // Observe preserves the existing Kit behavior, even for invalid input.
  const parsed = observe ? undefined : emailAddress.safeParse(email)
  if (parsed && !parsed.success) {
    return refuse('invalid-input', 400, 'Enter a valid email address.')
  }

  try {
    const result = await checkWithinDeadline(headers)
    if (result === timedOut) {
      check = 'timeout'
    } else {
      verdict = result
      check = 'ok'
    }
  } catch {
    check = 'error'
    if (!observe) return refuse('verification-unavailable', 503, retry)
  }
  if (
    !observe &&
    (!verdict?.isHuman ||
      verdict.isBot ||
      verdict.isVerifiedBot ||
      verdict.bypassed)
  ) {
    return refuse('not-verified', 403, retry)
  }
  if (
    process.env.VERCEL_ENV === 'preview' &&
    process.env.SUBSCRIBE_PREVIEW_NO_SEND === '1'
  ) {
    record('preview_no_send')
    if (!observe)
      console.info('subscribe_preview_stopped', {reason: 'verified-human'})
    return {
      ok: false as const,
      response: {
        status: 409,
        headers: [{key: 'Cache-Control', value: 'private, no-store'}],
        body: {
          code: 'preview-no-send',
          message: 'Signup stopped in this preview.',
        },
      } satisfies OutgoingResponse,
    }
  }
  if (parsed?.success && context.quota) {
    const {clientIp} = context.quota
    if (!clientIp) return refuse('quota-unavailable', 503, retry)
    try {
      const {reservePublicSubscribe} = await import('./subscribe-quota')
      const retryAfter = await reservePublicSubscribe(clientIp, parsed.data)
      if (retryAfter) {
        return refuse(
          'rate-limited',
          429,
          'Too many signup requests. Try again later.',
          retryAfter,
        )
      }
    } catch {
      return refuse('quota-unavailable', 503, retry)
    }
  }
  return {
    ok: true as const,
    mode: observe ? ('observe' as const) : ('enforce' as const),
    record,
  }
}
