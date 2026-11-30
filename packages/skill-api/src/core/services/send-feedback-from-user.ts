import {isIP} from 'node:net'
import {htmlToText} from 'html-to-text'
import {escape as escapeHtml} from 'lodash'
import sanitizeHtml from 'sanitize-html'
import {z} from 'zod'
import {getEmoji} from '../../client/get-feedback-emoji'
import type {SendFeedbackFromUserOptions} from '../types'
import {sendPostmarkEmail} from '../../lib/postmark'
import type {OutgoingResponse} from '../index'
import {postFeedbackToSlack} from '../../server/post-to-slack'
import {NodeHtmlMarkdown} from 'node-html-markdown'
import {prisma} from '@skillrecordings/database'

const email = z.string().trim().max(254).email()
const context = z.object({
  url: z
    .string()
    .max(2048)
    .transform((value) => {
      try {
        const url = new URL(value)
        if (
          ['https:', 'http:'].includes(url.protocol) &&
          !url.username &&
          !url.password
        ) {
          return url.href
        }
      } catch {
        // Context is optional. A bad URL should not discard the user's message.
      }
      return undefined
    })
    .optional()
    .catch(undefined),
  category: z
    .enum(['general', 'help', 'code', 'quote requested'])
    .optional()
    .catch(undefined),
  emotion: z
    .enum([
      ':heart_eyes:',
      ':unicorn_face:',
      ':sob:',
      ':neutral_face:',
      ':wave:',
      ':smiley:',
      ':moneybag:',
    ])
    .optional()
    .catch(undefined),
  location: z
    .string()
    .regex(/^[\w .\/-]{1,120}$/)
    .optional()
    .catch(undefined),
})
const feedback = z.object({
  email: z.unknown(),
  text: z.string().max(32_000),
  context: context.optional().catch(undefined),
  numberOfSeats: z.number().int().positive().safe().optional(),
})

// A bounded, best-effort burst limit per warm instance. Across instances, use
// a platform rate limit if stronger abuse protection is needed.
const windowMs = 600_000
const attempts = new Map<string, number>()
let currentWindow = -1

function rateLimit(clientIp: string | undefined) {
  const now = Date.now()
  const window = Math.floor(now / windowMs)
  if (window !== currentWindow) {
    attempts.clear()
    currentWindow = window
  }
  const ip = clientIp && isIP(clientIp) ? clientIp : 'unknown'
  const count = attempts.get(ip) ?? 0
  if (count >= 8 || (count === 0 && attempts.size >= 4096)) {
    return Math.ceil((windowMs - (now % windowMs)) / 1000)
  }
  attempts.set(ip, count + 1)
  return 0
}

function error(status: number, message: string): OutgoingResponse {
  return {status, body: {error: true, message}}
}

export async function sendFeedbackFromUser({
  body,
  session,
  config: {allowAnonymousFeedback, slack, site},
  clientIp,
}: SendFeedbackFromUserOptions): Promise<OutgoingResponse> {
  if (!session && !allowAnonymousFeedback) {
    return error(403, 'Sign in to send feedback.')
  }

  const input = feedback.safeParse(body)
  if (!input.success) return error(400, 'Check your feedback and try again.')
  const {context, numberOfSeats, text} = input.data
  const replyTo = email.safeParse(session ? session.email : input.data.email)
  if (!replyTo.success) {
    return session
      ? error(403, 'Sign in with an email address to send feedback.')
      : error(400, 'Enter a valid reply email address.')
  }
  const quote = context?.location === 'bulk-form'
  if ((quote && !numberOfSeats) || (!quote && !text.trim())) {
    return error(400, 'Check your feedback and try again.')
  }
  const retryAfter = rateLimit(clientIp)
  if (retryAfter) {
    return {
      ...error(429, 'Too many messages. Wait a few minutes and try again.'),
      headers: [{key: 'Retry-After', value: String(retryAfter)}],
    }
  }

  // Guests can leave a reply address, but it is never an identity or a lookup key.
  const userId = session?.id ?? session?.sub
  const senderName =
    typeof session?.name === 'string'
      ? session.name
          .replace(/[\r\n]+/g, ' ')
          .trim()
          .slice(0, 120)
      : ''
  const sender = session
    ? senderName || replyTo.data
    : 'Guest (unverified reply-to)'
  const label = quote ? 'Quote Requested' : 'Feedback'
  const emoji = context?.emotion ? `${getEmoji(context.emotion).image} ` : ''
  const safeText = sanitizeHtml(text)
  const markdown = NodeHtmlMarkdown.translate(safeText)
  const source = context?.url ? `<i>${escapeHtml(context.url)}</i>` : ''
  const details = quote
    ? `<p>${escapeHtml(sender)} requested a quote for ${escapeHtml(
        site.title,
      )} for ${numberOfSeats} seats.</p>`
    : ''
  const html = `${details}${safeText}${source ? ` ${source}` : ''}`

  try {
    if (typeof userId === 'string' && userId) {
      await prisma.comment.create({
        data: {userId, text: markdown, context, updatedAt: new Date()},
      })
    }

    const info = await sendPostmarkEmail({
      from: `${site.title} ${label} <${site.supportEmail}>`,
      to: site.supportEmail,
      replyTo: replyTo.data,
      subject: `${emoji}${label} from ${sender} about ${site.title}`,
      text: htmlToText(html),
      html,
    })
    if (!info)
      return error(503, 'Feedback could not be sent. Please try again later.')

    if (slack?.feedback) {
      await postFeedbackToSlack(markdown, context, sender, slack)
    }
    return {status: 200, body: {ok: true}}
  } catch {
    return error(500, 'Feedback could not be sent. Please try again later.')
  }
}
