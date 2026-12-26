import {createHmac, randomInt} from 'node:crypto'
import {isIP} from 'node:net'
import {getSdk} from '@skillrecordings/database'

const hour = 60 * 60 * 1000
const day = 24 * hour

export function makeSubscribeBuckets(
  ip: string,
  email: string,
  key: string,
  now: number,
) {
  const version = isIP(ip)
  if (!version || Buffer.byteLength(key) < 32)
    throw new Error('Subscribe quota configuration unavailable')
  const address = version === 6 ? new URL(`http://[${ip}]/`).hostname : ip
  const recipient = email.trim().toLowerCase()
  const rules = [
    {scope: 'ip', identity: address, windowMs: hour, limit: 3},
    {scope: 'ip', identity: address, windowMs: day, limit: 10},
    {scope: 'recipient', identity: recipient, windowMs: hour, limit: 1},
    {scope: 'recipient', identity: recipient, windowMs: day, limit: 2},
  ] as const
  // Keep this namespace order global: the DB reserves keys in this order.
  return rules.map(({scope, identity, windowMs, limit}) => {
    const windowStart = Math.floor(now / windowMs) * windowMs
    return {
      bucketKey: createHmac('sha256', key)
        .update(
          JSON.stringify([
            'kit-subscribe-v1',
            scope,
            identity,
            windowMs,
            windowStart,
          ]),
        )
        .digest('hex'),
      expiresAt: new Date(windowStart + windowMs),
      limit,
    }
  })
}

export async function reservePublicSubscribe(ip: string, email: string) {
  const now = Date.now()
  const buckets = makeSubscribeBuckets(
    ip,
    email,
    process.env.SUBSCRIBE_RATE_LIMIT_HMAC_KEY ?? '',
    now,
  )
  const sdk = getSdk()
  const result = await sdk.reserveSubscribeQuota(buckets)
  if (randomInt(32) === 0) {
    try {
      await sdk.pruneExpiredSubscribeQuota(new Date(now))
    } catch {
      console.warn('subscribe_quota_cleanup_failed', {
        reason: 'store_unavailable',
      })
    }
  }
  return result.allowed
    ? 0
    : Math.max(1, Math.ceil((result.expiresAt.getTime() - now) / 1000))
}
