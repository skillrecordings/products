import type {
  SkillRecordingsRequest,
  SkillRecordingsResponse,
} from '../core/types'
import {isIP} from 'node:net'
import {getToken} from 'next-auth/jwt'
import {getDecodedToken} from '../client/get-decoded-token'
import {IncomingRequest, SkillRecordingsHandler} from '../core'
import type {NextApiRequest, NextApiResponse} from 'next'
import {NextAuthOptions} from 'next-auth'
import {parseBody} from 'next/dist/server/api-utils/node/parse-body'
import {setCookie} from './utils'
import {SkillRecordingsAction, SkillRecordingsProvider} from '../router'
import {PaymentOptions} from '@skillrecordings/commerce-server'

/** Extract the host from the environment */
export function detectHost(forwardedHost: any) {
  // If we detect a Vercel environment, we can trust the host
  if (process.env.VERCEL) return forwardedHost
  // If `NEXTAUTH_URL` is `undefined` we fall back to "http://localhost:3000"
  return process.env.NEXTAUTH_URL
}

function getDeviceToken(req: NextApiRequest) {
  const splitAuthHeader = req.headers.authorization?.split(' ')
  if (!splitAuthHeader || splitAuthHeader?.length !== 2) return undefined
  return splitAuthHeader[1]
}

export function getSubscribeClientIp(req: NextApiRequest) {
  const source =
    process.env.VERCEL === '1'
      ? req.headers['x-vercel-forwarded-for']
      : req.socket.remoteAddress
  return typeof source === 'string' && isIP(source) ? source : undefined
}

async function SkillRecordingsNextHandler(
  req: NextApiRequest,
  res: NextApiResponse,
  options: SkillRecordingsOptions,
) {
  const {skillRecordings, ...query} = req.query
  const action = skillRecordings?.[0] as SkillRecordingsAction
  const feedback = req.method === 'POST' && action === 'send-feedback'
  const subscribe = req.method === 'POST' && action === 'subscribe'

  // Some session cookies are SameSite=None. Only accept the JSON transport
  // used by the widget; a cross-origin HTML form cannot send it.
  const contentType = req.headers['content-type']
    ?.split(';')[0]
    .trim()
    .toLowerCase()
  if (feedback && contentType !== 'application/json') {
    res.status(415)
    res.json({error: true, message: 'Feedback must be sent as JSON.'})
    return
  }

  // if it has a `stripe-signature` that we need to validate
  // then we don't want to parse the request body or else
  // the validation won't work. if we add additional webhook
  // providers that have similar validation mechanism (it's
  // common) they will need to be added to the array.
  const isWebhook = !feedback && 'stripe-signature' in req.headers
  const body =
    isWebhook || req.method === 'GET' ? req.body : await parseBody(req, '1mb')

  const token =
    feedback || action === 'subscriber' || action === 'answer'
      ? await getToken({
          // NextAuth v4 getToken reads only cookies and headers. Strip Authorization
          // rather than letting it fall back to a bearer token.
          req: {
            cookies: req.cookies,
            headers: {cookie: req.headers.cookie},
          } as NextApiRequest,
          cookieName: options.nextAuthOptions?.cookies?.sessionToken?.name,
          secureCookie: options.nextAuthOptions?.useSecureCookies,
          secret: options.nextAuthOptions?.secret,
          decode: options.nextAuthOptions?.jwt?.decode,
        })
      : await getDecodedToken({req}, getDeviceToken(req))

  // Only trust the platform's authenticated ingress header on Vercel.
  const forwarded =
    feedback && process.env.VERCEL === '1'
      ? req.headers['x-vercel-forwarded-for']
      : undefined
  const clientIp =
    typeof forwarded === 'string' && isIP(forwarded)
      ? forwarded
      : req.socket.remoteAddress

  const handler = await SkillRecordingsHandler({
    req: {
      host: detectHost(req.headers['x-forwarded-host']),
      ...(feedback && {clientIp}),
      ...(subscribe && {clientIp: getSubscribeClientIp(req)}),
      body,
      query,
      cookies: req.cookies,
      headers: req.headers,
      method: req.method,
      action,
      providerId: skillRecordings?.[1] as SkillRecordingsProvider,
      error: (req.query.error as string | undefined) ?? skillRecordings?.[1],
    },
    token,
    options,
    ...(isWebhook && {rawReq: req}),
  })

  res.status(handler.status ?? 200)

  handler.cookies?.forEach((cookie) => setCookie(res, cookie))
  handler.headers?.forEach((h) => res.setHeader(h.key, h.value))

  if (handler.redirect) {
    // If the request expects a return URL, send it as JSON
    // instead of doing an actual redirect.
    if (req.body?.json !== 'true') {
      // Could chain. .end() when lowest target is Node 14
      // https://github.com/nodejs/node/issues/33148
      res.status(302).setHeader('Location', handler.redirect)
      return res.end()
    }
    res.json({url: handler.redirect})
  } else if (
    handler.headers?.some(
      ({key, value}) => key === 'Content-Type' && value.startsWith('text/html'),
    )
  ) {
    res.send(handler.body)
  } else {
    res.json(handler.body)
  }

  res.end()
}

function SkillRecordings(options: SkillRecordingsOptions): any

function SkillRecordings(
  req: NextApiRequest,
  res: NextApiResponse,
  options: SkillRecordingsOptions,
): any

function SkillRecordings(
  ...args:
    | [SkillRecordingsOptions]
    | [NextApiRequest, NextApiResponse, SkillRecordingsOptions]
) {
  // TODO: understand what situations this affects

  if (args.length === 1) {
    return async (
      req: SkillRecordingsRequest,
      res: SkillRecordingsResponse,
    ) => {
      return await SkillRecordingsNextHandler(req, res, args[0])
    }
  }

  return SkillRecordingsNextHandler(args[0], args[1], args[2])
}

export type SlackFeedbackConfig = {
  channelId: string
  botUsername?: string
}
export type SlackConfig = {
  token: string
  feedback?: SlackFeedbackConfig
  redeem?: SlackFeedbackConfig
}

export interface SkillRecordingsOptions {
  site: {
    supportEmail: string
    title: string
  }
  subscribeSite?: string
  slack?: SlackConfig
  allowAnonymousFeedback?: boolean
  limitPublicSubscribe?: boolean
  nextAuthOptions?: NextAuthOptions
  paymentOptions?: PaymentOptions
  getAbility?: (req: IncomingRequest) => any
  onPurchase?: (purchaseId: string) => any
}

export default SkillRecordings
