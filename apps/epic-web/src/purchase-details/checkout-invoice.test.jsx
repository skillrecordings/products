/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import ThanksPage, {getServerSideProps} from '../pages/thanks/purchase'
import {getToken} from 'next-auth/jwt'
import {getSdk} from '@skillrecordings/database'
import {paymentOptions} from 'pages/api/skill/[...skillRecordings]'
import {getProduct} from 'lib/products'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('@skillrecordings/commerce-server', () => ({}))
jest.mock('@skillrecordings/ability', () => ({}))

jest.mock('@skillrecordings/skill-lesson/team/copy-invite-link', () => ({
  __esModule: true,
  default: () => null,
}))
jest.mock('react-wrap-balancer', () => ({
  __esModule: true,
  default: ({children}) => children,
}))
jest.mock(
  'components/app/layout',
  () => ({
    __esModule: true,
    default: ({children}) => children,
  }),
  {virtual: true},
)
jest.mock('lib/products', () => ({getProduct: jest.fn()}), {virtual: true})
jest.mock(
  'trpc/trpc.client',
  () => ({
    trpc: {
      purchaseUserTransfer: {forPurchaseId: {useQuery: () => ({data: []})}},
    },
  }),
  {virtual: true},
)
jest.mock(
  'purchase-transfer/purchase-transfer',
  () => ({Transfer: () => null}),
  {virtual: true},
)
jest.mock(
  'pages/api/skill/[...skillRecordings]',
  () => {
    const stripe = {
      getPaidCheckoutReturn: jest.fn(),
      getPurchaseInfo: jest.fn(),
    }
    return {paymentOptions: {providers: {stripe}, getProvider: () => stripe}}
  },
  {virtual: true},
)
jest.mock('pages/invoices', () => jest.requireActual('../pages/invoices'), {
  virtual: true,
})

async function load(
  query = {session_id: 'fixture-checkout', provider: 'stripe'},
) {
  const res = {setHeader: jest.fn()}
  const result = await getServerSideProps({req: {}, res, query})
  expect(res.setHeader).toHaveBeenCalledWith(
    'Cache-Control',
    'private, no-store',
  )
  return result
}

beforeEach(() => {
  jest.clearAllMocks()
  const purchase = {
    id: 'fixture-purchase',
    userId: 'fixture-owner',
    merchantSession: {identifier: 'fixture-checkout'},
    merchantCharge: {identifier: 'fixture-charge'},
    product: {name: 'Fixture invoice product'},
    productId: 'fixture-product',
    bulkCouponId: null,
    merchantChargeId: 'fixture-invoice',
    totalAmount: {toNumber: () => 132.47},
    createdAt: new Date(2025, 4, 23, 12),
    privateFixtureField: 'keep-server-side',
  }
  getSdk.mockReturnValue({
    getGuestCheckoutInvoice: jest.fn(async (charge, session) =>
      charge === purchase.merchantCharge.identifier &&
      session === purchase.merchantSession.identifier
        ? purchase.merchantChargeId
        : null,
    ),
    getOwnedCheckoutPurchase: jest.fn(async (subject, reference) =>
      subject === purchase.userId &&
      (reference.purchaseId === purchase.id ||
        reference.sessionId === purchase.merchantSession.identifier)
        ? purchase
        : null,
    ),
  })
  const info = {
    email: 'checkout@example.test',
    chargeIdentifier: 'fixture-charge',
    quantity: 1,
    product: {name: 'Fixture invoice product'},
    purchaseType: 'NEW_INDIVIDUAL_PURCHASE',
  }
  paymentOptions.providers.stripe.getPaidCheckoutReturn.mockResolvedValue(info)
  paymentOptions.providers.stripe.getPurchaseInfo.mockResolvedValue(info)
  getProduct.mockResolvedValue({
    name: 'Fixture checkout product',
    slug: 'fixture',
    state: 'active',
    status: 1,
  })
})

test('checkout renders the actual owner invoice card from the scoped server props', async () => {
  getToken.mockResolvedValue({sub: 'fixture-owner'})
  const {props} = await load()
  expect(props.purchase).toStrictEqual({
    id: 'fixture-purchase',
    merchantChargeId: 'fixture-invoice',
    totalAmount: 132.47,
    createdAt: new Date(2025, 4, 23, 12).toISOString(),
  })
  const html = renderToStaticMarkup(<ThanksPage {...props} />)
  expect(html).toContain('href="/invoices/fixture-invoice"')
  expect(html).toContain('Fixture invoice product')
  expect(html).toContain('May 23, 2025')
  expect(html).toContain('<sup>US</sup>$132<sup>47</sup></span>')
  expect(html).not.toContain('keep-server-side')
})

test.each([null, {sub: 'other-user'}])(
  'a paid return grants only the invoice link and thank-you content to a non-owner (%j)',
  async (token) => {
    getToken.mockResolvedValue(token)
    const result = await load()
    expect(getSdk().getGuestCheckoutInvoice).toHaveBeenCalledWith(
      'fixture-charge',
      'fixture-checkout',
    )
    expect(result).toStrictEqual({
      props: {guestCheckoutReturn: {merchantChargeId: 'fixture-invoice'}},
    })
    const html = renderToStaticMarkup(<ThanksPage {...result.props} />)
    expect(html).toContain('Thank you for your purchase')
    expect(html).toContain('href="/invoices/fixture-invoice"')
  },
)

test('a paid session linked to a different purchase returns the same 404 as a missing session', async () => {
  getToken.mockResolvedValue(null)
  const missing = await load({})
  expect(missing).toStrictEqual({notFound: true})
  expect(
    paymentOptions.providers.stripe.getPaidCheckoutReturn,
  ).not.toHaveBeenCalled()

  const query = {session_id: 'another-checkout'}
  expect(await load(query)).toStrictEqual(missing)
  expect(
    paymentOptions.providers.stripe.getPaidCheckoutReturn,
  ).toHaveBeenCalledWith(query.session_id)
})

test('a declined checkout verification returns no purchase data', async () => {
  getToken.mockResolvedValue(null)
  paymentOptions.providers.stripe.getPaidCheckoutReturn.mockResolvedValue(null)
  await expect(load()).resolves.toStrictEqual({notFound: true})
  expect(getSdk().getGuestCheckoutInvoice).not.toHaveBeenCalled()
})

test.each([
  [{session_id: 'fixture-checkout'}, {sessionId: 'fixture-checkout'}],
  [
    {session_id: 'bogus-checkout', purchaseId: 'fixture-purchase'},
    {purchaseId: 'fixture-purchase'},
  ],
  [{purchaseId: 'fixture-purchase'}, {purchaseId: 'fixture-purchase'}],
])(
  'an owner can open the receipt without guest Stripe verification (%j)',
  async (query, reference) => {
    getToken.mockResolvedValue({sub: 'fixture-owner'})
    const stripe = paymentOptions.providers.stripe
    // A previously paid return can expire; even the legacy Stripe detail lookup can fail.
    stripe.getPaidCheckoutReturn.mockResolvedValue(null)
    stripe.getPurchaseInfo.mockRejectedValue(
      new Error('Stripe temporarily unavailable'),
    )
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const {props} = await load(query)
      expect(getSdk().getOwnedCheckoutPurchase).toHaveBeenCalledWith(
        'fixture-owner',
        reference,
      )
      expect(stripe.getPaidCheckoutReturn).not.toHaveBeenCalled()
      expect(stripe.getPurchaseInfo).toHaveBeenCalledWith('fixture-checkout')
      expect(props.ownerReceipt.purchase).toMatchObject({
        id: 'fixture-purchase',
        merchantChargeId: 'fixture-invoice',
      })
      const html = renderToStaticMarkup(<ThanksPage {...props} />)
      expect(html).toContain('Thank you for your purchase')
      expect(html).toContain('href="/invoices/fixture-invoice"')
      expect(html).toContain('<sup>US</sup>$132<sup>47</sup></span>')
    } finally {
      warn.mockRestore()
    }
  },
)

test('an ambiguous owner session goes to invoices without trying guest verification', async () => {
  getToken.mockResolvedValue({sub: 'fixture-owner'})
  getSdk().getOwnedCheckoutPurchase.mockResolvedValue({kind: 'ambiguous'})
  await expect(load()).resolves.toStrictEqual({
    redirect: {destination: '/invoices', permanent: false},
  })
  expect(
    paymentOptions.providers.stripe.getPaidCheckoutReturn,
  ).not.toHaveBeenCalled()
})

test('a signed-in visitor cannot use an unowned purchase ID to select a receipt', async () => {
  getToken.mockResolvedValue({sub: 'other-user'})
  await expect(load({purchaseId: 'fixture-purchase'})).resolves.toStrictEqual({
    redirect: {destination: '/invoices', permanent: false},
  })
  expect(getSdk().getOwnedCheckoutPurchase).toHaveBeenCalledWith('other-user', {
    purchaseId: 'fixture-purchase',
  })
  expect(paymentOptions.providers.stripe.getPurchaseInfo).not.toHaveBeenCalled()
})
