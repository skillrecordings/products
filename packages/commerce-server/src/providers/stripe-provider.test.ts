import {getStripeSdk} from '@skillrecordings/stripe-sdk'
import Stripe from 'stripe'
import {determinePurchaseType} from '../determine-purchase-type'
import {StripeProvider} from './stripe-provider'

jest.mock('@skillrecordings/stripe-sdk', () => ({getStripeSdk: jest.fn()}))
jest.mock('../determine-purchase-type', () => ({
  ...jest.requireActual('../determine-purchase-type'),
  determinePurchaseType: jest.fn(),
}))
jest.mock('@skillrecordings/database', () => ({getSdk: () => ({})}))

const getCheckoutSession = jest.fn()
const id = 'fixture-checkout'
const complete = {
  id,
  status: 'complete',
  payment_status: 'paid',
  expires_at: Number.MAX_SAFE_INTEGER,
  customer: {id: 'fixture-customer', name: null, email: 'buyer@example.test'},
  line_items: {
    data: [{price: {product: {id: 'fixture-product', name: 'Fixture course'}}}],
  },
  payment_intent: {charges: {data: [{id: 'fixture-charge', amount: 100}]}},
}

const provider = () =>
  StripeProvider({
    defaultStripeClient: new Stripe('fixture-key', {apiVersion: '2020-08-27'}),
  })

beforeEach(() => {
  jest.clearAllMocks()
  jest
    .mocked(getStripeSdk)
    .mockReturnValue({getCheckoutSession, getCharge: jest.fn()})
  jest
    .mocked(determinePurchaseType)
    .mockResolvedValue('NEW_INDIVIDUAL_PURCHASE')
})

test('a paid and unexpired return loads purchase info for the returned charge', async () => {
  getCheckoutSession.mockResolvedValue(complete)
  await expect(provider().getPaidCheckoutReturn(id)).resolves.toMatchObject({
    chargeIdentifier: 'fixture-charge',
  })
  expect(getCheckoutSession).toHaveBeenCalledTimes(1)
  expect(getCheckoutSession).toHaveBeenCalledWith(id)
})

test.each([
  ['different session identifier', {id: 'other-session'}],
  ['incomplete checkout', {status: 'open'}],
  ['expired Stripe status', {status: 'expired'}],
  ['expired timestamp', {expires_at: 1}],
  ['unpaid checkout', {payment_status: 'unpaid'}],
])('rejects %s without reading purchase details', async (_label, patch) => {
  getCheckoutSession.mockResolvedValue({...complete, ...patch})
  await expect(provider().getPaidCheckoutReturn(id)).resolves.toBeNull()
  expect(determinePurchaseType).not.toHaveBeenCalled()
})

test('unknown Stripe checkout session returns no data', async () => {
  const error = new Stripe.errors.StripeInvalidRequestError({
    type: 'invalid_request_error',
    code: 'resource_missing',
  })
  getCheckoutSession.mockRejectedValue(error)
  await expect(provider().getPaidCheckoutReturn(id)).resolves.toBeNull()
  expect(determinePurchaseType).not.toHaveBeenCalled()
})
