import {sendPostmarkEmail} from '../lib/postmark'
import {alertUnfulfilledPurchase} from './alert-unfulfilled-purchase'

jest.mock('../lib/postmark', () => ({sendPostmarkEmail: jest.fn()}))

const originalEnv = process.env

afterEach(() => {
  process.env = originalEnv
  jest.clearAllMocks()
})

test('uses the invoice event ID in the action subject, header and first body line', async () => {
  process.env = {...originalEnv}
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL = 'support@example.test'
  delete process.env.PURCHASE_ALERT_EMAIL
  jest
    .mocked(sendPostmarkEmail)
    .mockResolvedValueOnce({messageId: 'postmark_1'})

  await alertUnfulfilledPurchase({
    site: 'epic-web',
    stripeEventId: 'evt_invoice',
    invoiceId: 'in_1',
    buyerEmail: 'buyer@example.test',
    productId: 'product_1',
    livemode: false,
  })

  const subject =
    'ACTION: paid, unfulfilled (ambiguous email): epic-web evt_invoice'
  expect(jest.mocked(sendPostmarkEmail).mock.calls).toEqual([
    [
      {
        from: 'support@example.test',
        to: 'support@example.test',
        subject,
        headers: {'X-Stripe-Event-Id': 'evt_invoice'},
        text: [
          subject,
          '',
          'Site: epic-web',
          'Stripe event ID: evt_invoice',
          'Invoice ID: in_1',
          'Product ID: product_1',
          'Buyer email: buyer@example.test',
          'Livemode: false',
          'Payment status: paid',
          '',
          "The buyer's email resembles an existing account, so the purchase was not attached. Verify the payer, then fulfil or refund today.",
        ].join('\n'),
      },
    ],
  ])
})
