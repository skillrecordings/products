import {prisma} from '@skillrecordings/database'
import {createVerificationUrl} from '../../server'
import type {SkillRecordingsHandlerParams} from '../types'
import {claimedSeats} from './claimed-seats'
import {createMagicLink} from './create-magic-link'
import {lookupUser} from './lookup-user'
import {stripeRefund} from './process-refund'
import {receiveInternalStripeWebhooks} from './process-stripe-webhook'
import {transferPurchase} from './transfer-purchase'
import {updateName} from './update-name'

jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({}),
  prisma: {user: {findUnique: jest.fn(), findMany: jest.fn()}},
}))
jest.mock('@skillrecordings/stripe-sdk', () => ({defaultContext: {stripe: {}}}))
jest.mock('@skillrecordings/commerce-server', () => ({
  NO_ASSOCIATED_PRODUCT: 'no-associated-product',
}))
jest.mock('./convertkit', () => ({}))
jest.mock('../../server', () => ({createVerificationUrl: jest.fn()}))

const originalSecret = process.env.SKILL_SECRET
const testSecret = 'test-secret'
const routes = [
  ['claimed', claimedSeats],
  ['create-magic-link', createMagicLink],
  ['lookup', lookupUser],
  ['refund', stripeRefund],
  ['webhook', receiveInternalStripeWebhooks],
  ['transfer', transferPurchase],
  ['nameUpdate', updateName],
] as const

function request(
  action: SkillRecordingsHandlerParams['req']['action'],
  header?: unknown,
) {
  const params: SkillRecordingsHandlerParams = {
    token: null,
    req: {
      action,
      headers: header === undefined ? {} : {'x-skill-secret': header},
      query: {bulkCouponId: 'test-coupon', email: 'test@example.test'},
      body: {},
    },
    options: {site: {title: 'Test Site', supportEmail: 'support@example.test'}},
  }
  return {params, paymentOptions: undefined}
}

beforeEach(() => jest.clearAllMocks())
afterEach(() => {
  if (originalSecret === undefined) delete process.env.SKILL_SECRET
  else process.env.SKILL_SECRET = originalSecret
})

it.each(routes)(
  '%s refuses when no secret is configured or supplied',
  async (action, handler) => {
    delete process.env.SKILL_SECRET
    await expect(handler(request(action))).resolves.toEqual({
      status: 401,
      body: {error: 'Unauthorized'},
    })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(prisma.user.findMany).not.toHaveBeenCalled()
    expect(createVerificationUrl).not.toHaveBeenCalled()
  },
)

it.each(routes)(
  '%s refuses a blank configuration and header',
  async (action, handler) => {
    process.env.SKILL_SECRET = ''
    await expect(handler(request(action, ''))).resolves.toMatchObject({
      status: 401,
    })
  },
)

it.each([undefined, 'wrong-value', [testSecret], ''])(
  'refuses an invalid header (%p) even when configured',
  async (header) => {
    process.env.SKILL_SECRET = testSecret
    await expect(
      claimedSeats(request('claimed', header)),
    ).resolves.toMatchObject({status: 401})
    expect(prisma.user.findMany).not.toHaveBeenCalled()
  },
)

it('permits a correctly authenticated request to reach the service', async () => {
  process.env.SKILL_SECRET = testSecret
  jest.mocked(prisma.user.findMany).mockResolvedValueOnce([])
  await expect(claimedSeats(request('claimed', testSecret))).resolves.toEqual({
    status: 200,
    body: [],
  })
})
