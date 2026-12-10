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
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing',
  () => ({
    formatUsd: (amount) => {
      const [dollars, cents] = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
      })
        .format(amount)
        .split('.')
      return {dollars, cents}
    },
  }),
  {virtual: true},
)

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
    const stripe = {getPurchaseInfo: jest.fn()}
    return {paymentOptions: {providers: {stripe}, getProvider: () => stripe}}
  },
  {virtual: true},
)
jest.mock('pages/invoices', () => jest.requireActual('../pages/invoices'), {
  virtual: true,
})

const load = () =>
  getServerSideProps({req: {}, query: {session_id: 'fixture-checkout'}})

beforeEach(() => {
  getSdk.mockReturnValue({
    getPurchaseForStripeCharge: jest.fn().mockResolvedValue({
      id: 'fixture-purchase',
      userId: 'fixture-owner',
      productId: 'fixture-product',
      merchantChargeId: 'fixture-invoice',
      totalAmount: {toNumber: () => 132.47},
      createdAt: new Date(2025, 4, 23, 12),
      privateFixtureField: 'keep-server-side',
    }),
  })
  paymentOptions.providers.stripe.getPurchaseInfo.mockResolvedValue({
    email: 'checkout@example.test',
    chargeIdentifier: 'fixture-charge',
    quantity: 1,
    product: {name: 'Fixture invoice product'},
    purchaseType: 'NEW_INDIVIDUAL_PURCHASE',
  })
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
  expect(html.replace(/<[^>]*>/g, '')).toMatch(/132\.?47/)
  expect(html).not.toContain('keep-server-side')
})

test.each([{sub: 'other-user'}, null])(
  'checkout does not serialize invoice fields for a non-owner (%j)',
  async (token) => {
    getToken.mockResolvedValue(token)
    const {props} = await load()
    expect(props.purchase).toBeNull()
    expect(JSON.stringify(props)).not.toMatch(
      /fixture-invoice|fixture-purchase|132\.47|keep-server-side/,
    )
    const html = renderToStaticMarkup(<ThanksPage {...props} />)
    expect(html).not.toContain('/invoices/')
    expect(html).not.toContain('May 23, 2025')
  },
)
