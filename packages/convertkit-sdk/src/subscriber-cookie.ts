import {createHmac, timingSafeEqual} from 'node:crypto'
import type {Cookie} from './cookie'

export const subscriberCookieName = 'ck_subscriber'
export const subscriberCookieMaxAge = 365 * 24 * 60 * 60

function signature(payload: string, secret: string) {
  return createHmac('sha256', secret)
    .update(`skillrecordings:kit-subscription:${payload}`)
    .digest()
}

// This proves an on-site subscription flow ran, not that the browser owns a
// Kit address or an application account. Do not put either identity in it.
export function signSubscriberCookie(
  secret = process.env.NEXTAUTH_SECRET,
  now = Date.now(),
): string | undefined {
  if (!secret?.trim()) return
  const expires = Math.floor(now / 1000) + subscriberCookieMaxAge
  const payload = `v1.${expires}`
  return `${payload}.${signature(payload, secret).toString('base64url')}`
}

export function createSubscriberCookie(): Cookie | undefined {
  const value = signSubscriberCookie()
  if (!value) return
  return {
    name: subscriberCookieName,
    value,
    options: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: subscriberCookieMaxAge,
    },
  }
}

export function hasSignedSubscriberCookie(
  value: string | undefined,
  secret = process.env.NEXTAUTH_SECRET,
  now = Date.now(),
): boolean {
  if (!value || !secret?.trim()) return false
  const parts = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value)
  if (!parts || Number(parts[1]) <= Math.floor(now / 1000)) return false
  const received = Buffer.from(parts[2], 'base64url')
  const expected = signature(`v1.${parts[1]}`, secret)
  return (
    received.toString('base64url') === parts[2] &&
    received.length === expected.length &&
    timingSafeEqual(received, expected)
  )
}
