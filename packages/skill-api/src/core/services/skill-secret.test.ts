import {prisma, type Purchase, type User} from '@skillrecordings/database'
import {defaultContext} from '@skillrecordings/stripe-sdk'
import {mock} from 'jest-mock-extended'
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
  getSdk: () => ({updatePurchaseStatusForCharge: async () => true}),
  prisma: {
    user: {findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn()},
    purchase: {findUnique: jest.fn(), update: jest.fn()},
    purchaseUserTransfer: {create: jest.fn()},
    $transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
  },
}))
jest.mock('@skillrecordings/stripe-sdk', () => ({
  defaultContext: {
    stripe: {refunds: {create: async () => ({id: 'test-refund'})}},
  },
}))
jest.mock('@skillrecordings/commerce-server', () => ({
  NO_ASSOCIATED_PRODUCT: 'no-associated-product',
  StripeProvider: () => ({}),
  defaultPaymentOptions: () => ({providers: {stripe: {}}}),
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
  fields?: Pick<SkillRecordingsHandlerParams['req'], 'query' | 'body'>,
) {
  const params: SkillRecordingsHandlerParams = {
    token: null,
    req: {
      action,
      headers: header === undefined ? {} : {'x-skill-secret': header},
      query: {bulkCouponId: 'test-coupon', email: 'test@example.test'},
      body: {},
      ...fields,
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
    for (const blank of ['', ' \t']) {
      process.env.SKILL_SECRET = blank
      await expect(handler(request(action, blank))).resolves.toMatchObject({
        status: 401,
      })
    }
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

it('permits a correctly authenticated claimed-seats request', async () => {
  process.env.SKILL_SECRET = testSecret
  jest.mocked(prisma.user.findMany).mockResolvedValueOnce([])
  await expect(claimedSeats(request('claimed', testSecret))).resolves.toEqual({
    status: 200,
    body: [],
  })
})

describe.each([
  ['claimed', claimedSeats, ['bulkCouponId']],
  ['lookup', lookupUser, ['email']],
  ['nameUpdate', updateName, ['userId', 'newName']],
  ['refund', stripeRefund, ['stripeChargeId']],
  ['refund', stripeRefund, ['merchantChargeId']],
  [
    'transfer',
    transferPurchase,
    ['purchaseId', 'sourceUserId', 'targetUserEmail'],
  ],
] as const)('%s takes only text', (action, service, names) => {
  const good = Object.fromEntries(names.map((name) => [name, 'text']))
  const notText = [undefined, null, '', 7, {}, {a: 'x'}, ['a', 'b']]

  it.each(names.flatMap((name) => notText.map((value) => [name, value])))(
    'as its %s, not %j',
    async (name, value) => {
      process.env.SKILL_SECRET = testSecret
      const body = {...good, [String(name)]: value}
      const params = request(action, testSecret, {query: {}, body})
      await expect(service(params)).resolves.toMatchObject({status: 400})
      for (const model of [prisma.user, prisma.purchase])
        for (const call of Object.values(model))
          expect(call).not.toHaveBeenCalled()
    },
  )
})

const testUser = mock<User>({
  id: 'test-user',
  email: 'test@example.test',
  name: 'Test User',
})

it('permits an authenticated user lookup', async () => {
  process.env.SKILL_SECRET = testSecret
  jest.mocked(prisma.user.findUnique).mockResolvedValueOnce(testUser)
  await expect(lookupUser(request('lookup', testSecret))).resolves.toEqual({
    status: 200,
    body: testUser,
  })
})

it('permits an authenticated magic-link request', async () => {
  process.env.SKILL_SECRET = testSecret
  const url = 'https://example.test/login'
  jest
    .mocked(createVerificationUrl)
    .mockResolvedValueOnce({url, token: 'test-token', expires: new Date(0)})
  await expect(
    createMagicLink(request('create-magic-link', testSecret)),
  ).resolves.toEqual({status: 200, body: {url}})
})

it('permits an authenticated name update', async () => {
  process.env.SKILL_SECRET = testSecret
  const updatedUser = mock<User>({id: testUser.id, name: 'Updated Test User'})
  jest.mocked(prisma.user.findUnique).mockResolvedValueOnce(testUser)
  jest.mocked(prisma.user.update).mockResolvedValueOnce(updatedUser)
  const params = request('nameUpdate', testSecret, {
    query: {userId: testUser.id, newName: updatedUser.name},
    body: {},
  })
  await expect(updateName(params)).resolves.toEqual({
    status: 200,
    body: updatedUser,
  })
  expect(prisma.user.update).toHaveBeenCalledWith({
    where: {id: testUser.id},
    data: {name: updatedUser.name},
  })
})

it('permits an authenticated internal Stripe event', async () => {
  process.env.SKILL_SECRET = testSecret
  const params = request('webhook', testSecret, {
    query: {},
    body: {
      event: {
        type: 'unhandled.test.event',
        data: {object: {id: 'test-object', object: 'test'}},
      },
    },
  })
  await expect(receiveInternalStripeWebhooks(params)).resolves.toEqual({
    status: 200,
    body: 'not handled',
  })
})

it('permits an authenticated refund', async () => {
  process.env.SKILL_SECRET = testSecret
  const params = request('refund', testSecret, {
    query: {stripeChargeId: 'test-charge'},
    body: {},
  })
  await expect(stripeRefund(params)).resolves.toEqual({
    status: 200,
    body: {id: 'test-refund'},
  })
})

it('permits an authenticated purchase transfer', async () => {
  process.env.SKILL_SECRET = testSecret
  const target = mock<User>({id: 'test-target', email: 'target@example.test'})
  const purchase = mock<Purchase & {merchantCharge: null}>({
    id: 'test-purchase',
    userId: testUser.id,
    merchantCharge: null,
  })
  const updatedPurchase = mock<Purchase>({id: purchase.id, userId: target.id})
  jest
    .mocked(prisma.user.findUnique)
    .mockResolvedValueOnce(testUser)
    .mockResolvedValueOnce(target)
  jest.mocked(prisma.purchase.findUnique).mockResolvedValueOnce(purchase)
  jest.mocked(prisma.purchase.update).mockResolvedValueOnce(updatedPurchase)
  const params = request('transfer', testSecret, {
    query: {
      purchaseId: purchase.id,
      sourceUserId: testUser.id,
      targetUserEmail: target.email,
    },
    body: {},
  })
  await expect(transferPurchase(params)).resolves.toEqual({
    status: 200,
    body: updatedPurchase,
  })
  expect(prisma.purchaseUserTransfer.create).toHaveBeenCalledTimes(1)
})

it.each(['stripeChargeId', 'merchantChargeId'])(
  'refunds the charge named by %s',
  async (name) => {
    process.env.SKILL_SECRET = testSecret
    const refund = jest.spyOn(defaultContext.stripe.refunds, 'create')
    const params = request('refund', testSecret, {
      query: {},
      body: {[name]: 'test-charge'},
    })
    await expect(stripeRefund(params)).resolves.toMatchObject({status: 200})
    expect(refund).toHaveBeenCalledWith({charge: 'test-charge'})
    refund.mockRestore()
  },
)

it('uses the value in the address before the one in the body', async () => {
  process.env.SKILL_SECRET = testSecret
  const params = request('lookup', testSecret, {
    query: {email: 'address@example.test'},
    body: {email: 'body@example.test'},
  })
  await expect(lookupUser(params)).resolves.toMatchObject({status: 200})
  expect(prisma.user.findUnique).toHaveBeenCalledWith(
    expect.objectContaining({where: {email: 'address@example.test'}}),
  )
})

it('accepts an exact non-ASCII secret without Unicode normalization', async () => {
  process.env.SKILL_SECRET = 'café-test'
  jest.mocked(prisma.user.findMany).mockResolvedValueOnce([])
  await expect(
    claimedSeats(request('claimed', 'café-test')),
  ).resolves.toMatchObject({status: 200})
  await expect(
    claimedSeats(request('claimed', 'cafe\u0301-test')),
  ).resolves.toMatchObject({status: 401})
})
