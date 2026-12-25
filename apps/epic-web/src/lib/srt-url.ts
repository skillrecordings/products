import {createHmac, timingSafeEqual} from 'crypto'

/**
 * Mux fetches a video's subtitles from us and carries no session, so the
 * address we give it is signed for one video resource and expires. Anyone
 * else needs access to the video to read its subtitles.
 */
const LABEL = 'epic-web:srt-url:v1:'
const TTL_SECONDS = 24 * 60 * 60

const sign = (secret: string, videoResourceId: string, expiresAt: string) =>
  createHmac('sha256', secret)
    .update(`${LABEL}${videoResourceId}:${expiresAt}`)
    .digest()

/** The address Mux fetches. It is a credential, so don't log it. */
export const signedSrtUrl = (
  baseUrl: string,
  videoResourceId: string,
  secret = process.env.NEXTAUTH_SECRET,
  nowSeconds = Math.floor(Date.now() / 1000),
) => {
  if (!secret) {
    throw new Error('NEXTAUTH_SECRET is required to sign the subtitle address')
  }
  const exp = String(nowSeconds + TTL_SECONDS)
  const sig = sign(secret, videoResourceId, exp).toString('hex')
  return `${baseUrl}/api/videoResource/${encodeURIComponent(
    videoResourceId,
  )}/srt?${new URLSearchParams({exp, sig})}`
}

export const isSignedSrtRequest = (
  videoResourceId: string,
  {exp, sig}: {exp?: unknown; sig?: unknown},
  secret = process.env.NEXTAUTH_SECRET,
  nowSeconds = Math.floor(Date.now() / 1000),
) => {
  if (!secret) return false
  if (typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return false
  if (typeof exp !== 'string' || !/^\d{1,12}$/.test(exp)) return false
  if (Number(exp) < nowSeconds) return false
  return timingSafeEqual(
    sign(secret, videoResourceId, exp),
    new Uint8Array(Buffer.from(sig, 'hex')),
  )
}
