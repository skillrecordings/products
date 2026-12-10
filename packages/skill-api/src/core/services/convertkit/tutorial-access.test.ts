import {
  fetchSubscriber,
  hasActiveConvertkitSubscription,
  hasSignedSubscriberCookie,
  setConvertkitSubscriberFields,
  subscribeToEndpoint,
} from '@skillrecordings/convertkit-sdk'
import {subscribeForTutorialAccess} from './subscribe-to-convertkit'

jest.mock('@skillrecordings/convertkit-sdk', () => ({
  ...jest.requireActual('@skillrecordings/convertkit-sdk'),
  fetchSubscriber: jest.fn(),
  hasActiveConvertkitSubscription: jest.fn(),
  setConvertkitSubscriberFields: jest.fn(),
  subscribeToEndpoint: jest.fn(),
}))

const email = 'reader@example.test'
const secret = process.env.NEXTAUTH_SECRET
const form = process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM

beforeEach(() => {
  jest.resetAllMocks()
  process.env.NEXTAUTH_SECRET = 'tutorial-fixture-secret'
  process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM = 'fixture-form'
})

afterEach(() => {
  if (secret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = secret
  if (form === undefined) delete process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM
  else process.env.NEXT_PUBLIC_CONVERTKIT_SIGNUP_FORM = form
})

function submit(body: Record<string, unknown> = {email}) {
  return subscribeForTutorialAccess({
    params: {
      token: null,
      req: {action: 'tutorial-access', body, headers: {}, query: {}},
      options: {site: {title: 'Test', supportEmail: 'support@example.test'}},
    },
  })
}

it('returns the same signed subscription state for active and new readers without any field writes', async () => {
  jest.mocked(hasActiveConvertkitSubscription).mockResolvedValueOnce(true)
  const active = await submit({email, fields: {arbitrary: 'value'}})
  expect(active).toMatchObject({status: 200, body: {subscribed: true}})
  expect(hasSignedSubscriberCookie(active.cookies?.[0].value)).toBe(true)
  expect(subscribeToEndpoint).not.toHaveBeenCalled()

  jest.mocked(hasActiveConvertkitSubscription).mockResolvedValueOnce(false)
  jest.mocked(subscribeToEndpoint).mockResolvedValueOnce({id: 42})
  const fresh = await submit({
    email,
    form: 'client-form',
    tag: 'client-tag',
    fields: {arbitrary: 'value'},
  })
  expect(fresh).toMatchObject({status: 200, body: active.body})
  expect(hasSignedSubscriberCookie(fresh.cookies?.[0].value)).toBe(true)
  expect(subscribeToEndpoint).toHaveBeenCalledWith(
    '/forms/fixture-form/subscribe',
    {email},
  )
  expect(fetchSubscriber).not.toHaveBeenCalled()
  expect(setConvertkitSubscriberFields).not.toHaveBeenCalled()
})

it('does not fall through to signup if the lookup is unavailable', async () => {
  jest
    .mocked(hasActiveConvertkitSubscription)
    .mockRejectedValueOnce(new Error('fixture'))
  await expect(submit()).resolves.toEqual({status: 503})
  expect(subscribeToEndpoint).not.toHaveBeenCalled()
})

it('does not issue signed state if the new signup has no valid subscriber response', async () => {
  jest.mocked(hasActiveConvertkitSubscription).mockResolvedValueOnce(false)
  jest.mocked(subscribeToEndpoint).mockResolvedValueOnce({id: 0})
  await expect(submit()).resolves.toEqual({status: 503})
})

it('requires a valid email and a configured signing key before looking it up', async () => {
  await expect(submit({email: 'not-an-email'})).resolves.toEqual({status: 400})
  delete process.env.NEXTAUTH_SECRET
  await expect(submit()).resolves.toEqual({status: 503})
  expect(hasActiveConvertkitSubscription).not.toHaveBeenCalled()
})
