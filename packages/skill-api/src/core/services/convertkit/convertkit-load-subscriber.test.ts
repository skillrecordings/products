import type {SkillRecordingsHandlerParams} from '../../types'
import {
  getSubscriberByEmail,
  signSubscriberCookie,
  fetchSubscriber,
  subscribeToEndpoint,
  setConvertkitSubscriberFields,
} from '@skillrecordings/convertkit-sdk'
import {prisma, type User} from '@skillrecordings/database'
import {mock} from 'jest-mock-extended'
import {convertkitLoadSubscriber} from './convertkit-load-subscriber'
import {subscribeToConvertkit} from './subscribe-to-convertkit'

jest.mock('@skillrecordings/convertkit-sdk', () => ({
  ...jest.requireActual('@skillrecordings/convertkit-sdk'),
  getSubscriberByEmail: jest.fn(),
  fetchSubscriber: jest.fn(),
  subscribeToEndpoint: jest.fn(),
  setConvertkitSubscriberFields: jest.fn(),
}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {user: {findUnique: jest.fn()}},
}))

const originalSecret = process.env.NEXTAUTH_SECRET
beforeEach(() => {
  jest.clearAllMocks()
  process.env.NEXTAUTH_SECRET = 'synthetic-cookie-test-secret'
})
afterEach(() => {
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
})

function load(
  cookies: Record<string, string> = {},
  query = {},
  token: SkillRecordingsHandlerParams['token'] = null,
) {
  const params: SkillRecordingsHandlerParams = {
    token,
    req: {action: 'subscriber', cookies, query, headers: {}, body: {}},
    options: {site: {title: 'Test', supportEmail: 'support@example.test'}},
  }
  return convertkitLoadSubscriber({params})
}

const email = 'reader@example.test'
function signup(body: Record<string, unknown> = {email}) {
  return subscribeToConvertkit({
    params: {
      token: null,
      req: {action: 'subscribe', body, headers: {}, query: {}},
      options: {site: {title: 'Test', supportEmail: 'support@example.test'}},
    },
  })
}

it('mints signed state on the server signup path, not through a subsequent ID lookup', async () => {
  jest.mocked(subscribeToEndpoint).mockResolvedValueOnce({id: 42})
  const response = await signup()
  expect(response.body).toEqual({id: 42, email_address: email})
  const cookies = response.cookies ?? []
  expect(cookies).toHaveLength(1)
  const cookie = cookies[0]
  expect(cookie).toMatchObject({
    name: 'ck_subscriber',
    options: {httpOnly: true, sameSite: 'lax'},
  })
  await expect(
    load({ck_subscriber: String(cookie.value)}),
  ).resolves.toMatchObject({body: {subscribed: true}})
})

it.each([undefined, '', ' \t '])(
  'does not issue or trust signed state with invalid signing configuration (%p)',
  async (secret) => {
    const previouslySigned = signSubscriberCookie()
    if (!previouslySigned) throw new Error('Expected a valid test cookie')
    if (secret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = secret
    jest.mocked(subscribeToEndpoint).mockResolvedValueOnce({id: 42})
    expect((await signup()).cookies).toEqual([])
    await expect(
      load({ck_subscriber: previouslySigned}),
    ).resolves.toMatchObject({
      body: {subscribed: false},
    })
    expect(getSubscriberByEmail).not.toHaveBeenCalled()
  },
)

it('keeps the signed marker when the secondary signup enrichment fails', async () => {
  jest.mocked(subscribeToEndpoint).mockResolvedValueOnce({id: 42})
  jest.mocked(fetchSubscriber).mockResolvedValueOnce({id: 42, fields: {}})
  jest
    .mocked(setConvertkitSubscriberFields)
    .mockRejectedValueOnce(new Error('Enrichment unavailable'))
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const response = await signup({email, fields: {topic: 'tests'}})
    expect(response.cookies).toHaveLength(1)
    await expect(
      load({ck_subscriber: String(response.cookies?.[0].value)}),
    ).resolves.toMatchObject({body: {subscribed: true}})
  } finally {
    warn.mockRestore()
  }
})

it('returns no identity and sets no cookie for raw subscriber or learner hints', async () => {
  await expect(
    load(
      {ck_subscriber_id: '9999'},
      {ck_subscriber_id: '9999', learner: 'other-user'},
    ),
  ).resolves.toEqual({
    status: 200,
    body: {subscribed: false},
    headers: [{key: 'Cache-Control', value: 'private, no-store'}],
  })
})

it('looks up private subscriber state only for the session owner', async () => {
  jest
    .mocked(prisma.user.findUnique)
    .mockResolvedValueOnce(mock<User>({email: 'session@example.test'}))
  const subscriber = {id: 12, email_address: 'session@example.test', fields: {}}
  jest.mocked(getSubscriberByEmail).mockResolvedValueOnce(subscriber)
  await expect(
    load(
      {ck_subscriber_id: '9999'},
      {learner: 'other-user'},
      {sub: 'session-user'},
    ),
  ).resolves.toMatchObject({body: {subscribed: true, subscriber}})
  expect(prisma.user.findUnique).toHaveBeenCalledWith({
    where: {id: 'session-user'},
    select: {email: true},
  })
  expect(getSubscriberByEmail).toHaveBeenCalledWith('session@example.test')
})

it('accepts signed state without returning private subscriber fields', async () => {
  const cookie = signSubscriberCookie()
  if (!cookie) throw new Error('Expected a cookie for the test secret')
  await expect(load({ck_subscriber: cookie})).resolves.toMatchObject({
    body: {subscribed: true},
  })
})

it('rejects tampered, expired and legacy unsigned values', async () => {
  const cookie = signSubscriberCookie()
  if (!cookie) throw new Error('Expected a cookie for the test secret')
  const tampered = cookie.replace(
    /^v1\.(\d+)/,
    (_, expires: string) => `v1.${Number(expires) + 1}`,
  )
  const expired = signSubscriberCookie(process.env.NEXTAUTH_SECRET, 0) ?? ''
  for (const value of [
    tampered,
    expired,
    JSON.stringify({id: 9999, email_address: 'other@example.test'}),
  ]) {
    await expect(load({ck_subscriber: value})).resolves.toMatchObject({
      body: {subscribed: false},
    })
  }
})
