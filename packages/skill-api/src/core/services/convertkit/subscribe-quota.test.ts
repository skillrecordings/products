import {makeSubscribeBuckets} from './subscribe-quota'

jest.mock('@skillrecordings/database', () => ({}))

const secret = 'fixture-quota-key-is-not-a-real-credential'
const at = Date.UTC(2026, 11, 10, 23, 59, 59)
const ip = '192.0.2.1'
const email = 'Learner@example.test'

function buckets({address = ip, recipient = email, now = at} = {}) {
  return makeSubscribeBuckets(address, recipient, secret, now)
}

test('uses separate hourly/daily HMAC buckets with the agreed limits', () => {
  const result = buckets()
  expect(result.map((bucket) => bucket.limit)).toStrictEqual([3, 10, 1, 2])
  expect(new Set(result.map((bucket) => bucket.bucketKey)).size).toBe(4)
  expect(result.every(({bucketKey}) => /^[a-f0-9]{64}$/.test(bucketKey))).toBe(
    true,
  )
  expect(
    result.every(
      ({expiresAt}) => expiresAt.toISOString() === '2026-12-11T00:00:00.000Z',
    ),
  ).toBe(true)
  expect(JSON.stringify(result)).not.toContain(ip)
  expect(JSON.stringify(result)).not.toContain(email)
})

test('the same normalized recipient shares quota across IPs; the IP quota is not shared', () => {
  const a = buckets()
  const b = buckets({address: '192.0.2.2', recipient: ' learner@EXAMPLE.TEST '})
  expect(a.slice(2)).toStrictEqual(b.slice(2))
  expect(a.slice(0, 2)).not.toStrictEqual(b.slice(0, 2))
})

test('hour changes reset only hourly quotas; a new UTC day also resets daily quotas', () => {
  const earlier = buckets({now: at - 60 * 60 * 1000})
  const sameDay = buckets()
  const nextDay = buckets({now: at + 1000})
  expect(earlier[0]).not.toStrictEqual(sameDay[0])
  expect(earlier[2]).not.toStrictEqual(sameDay[2])
  expect(earlier[1]).toStrictEqual(sameDay[1])
  expect(earlier[3]).toStrictEqual(sameDay[3])
  expect(sameDay[1]).not.toStrictEqual(nextDay[1])
  expect(sameDay[3]).not.toStrictEqual(nextDay[3])
})

test('equivalent textual IPv6 addresses cannot split the quota', () => {
  expect(buckets({address: '2001:db8::1'})).toStrictEqual(
    buckets({address: '2001:0db8:0:0:0:0:0:0001'}),
  )
})

test('missing trusted IP or HMAC material fails closed', () => {
  expect(() => buckets({address: '192.0.2.1, 192.0.2.3'})).toThrow()
  expect(() => makeSubscribeBuckets(ip, email, '', at)).toThrow()
})
