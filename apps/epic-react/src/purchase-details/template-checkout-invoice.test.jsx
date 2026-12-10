/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import ThanksPage, {
  getServerSideProps,
} from '../../../../packages/create-skill-app/templates/next/src/pages/thanks/purchase'
import {getToken} from 'next-auth/jwt'
import {getSdk} from '@skillrecordings/database'
import {paymentOptions} from '../../../../packages/create-skill-app/templates/next/src/pages/api/skill/[...skillRecordings]'
import {getProduct} from '@/lib/products'

// The scaffold is not an installed workspace. Supply its dependencies from
// this fixture's Epic React workspace while loading the actual scaffold pages.
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}), {virtual: true})
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}), {
  virtual: true,
})
jest.mock('@skillrecordings/commerce-server', () => ({}), {virtual: true})
jest.mock('@skillrecordings/ability', () => ({}), {virtual: true})
jest.mock(
  '@skillrecordings/skill-lesson/lib/owned-checkout-purchase',
  () =>
    jest.requireActual(
      '../../../../packages/skill-lesson/lib/owned-checkout-purchase',
    ),
  {virtual: true},
)
jest.mock('next/image', () => ({__esModule: true, default: () => null}), {
  virtual: true,
})
jest.mock('next/link', () => jest.requireActual('next/link'), {virtual: true})
jest.mock(
  '@skillrecordings/skill-lesson/lib/get-verified-checkout-return',
  () =>
    jest.requireActual(
      '@skillrecordings/skill-lesson/lib/get-verified-checkout-return',
    ),
  {virtual: true},
)
jest.mock(
  '@skillrecordings/skill-lesson/lib/checkout-return-thanks',
  () =>
    jest.requireActual(
      '@skillrecordings/skill-lesson/lib/checkout-return-thanks',
    ),
  {virtual: true},
)
jest.mock(
  '@heroicons/react/solid',
  () => jest.requireActual('@heroicons/react/solid'),
  {virtual: true},
)
jest.mock(
  '@skillrecordings/ui/utils/cn',
  () => jest.requireActual('@skillrecordings/ui/utils/cn'),
  {virtual: true},
)
jest.mock('date-fns', () => jest.requireActual('date-fns'), {virtual: true})
jest.mock('lodash', () => jest.requireActual('lodash'), {virtual: true})
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/format-usd',
  () =>
    jest.requireActual(
      '@skillrecordings/skill-lesson/path-to-purchase/format-usd',
    ),
  {virtual: true},
)
jest.mock(
  '@skillrecordings/types',
  () => ({
    NEW_INDIVIDUAL_PURCHASE: 'NEW_INDIVIDUAL_PURCHASE',
    EXISTING_BULK_COUPON: 'EXISTING_BULK_COUPON',
    INDIVIDUAL_TO_BULK_UPGRADE: 'INDIVIDUAL_TO_BULK_UPGRADE',
    NEW_BULK_COUPON: 'NEW_BULK_COUPON',
  }),
  {virtual: true},
)
jest.mock(
  '@skillrecordings/skill-lesson/team/copy-invite-link',
  () => ({__esModule: true, default: () => null}),
  {virtual: true},
)
jest.mock(
  'react-wrap-balancer',
  () => ({__esModule: true, default: ({children}) => children}),
  {virtual: true},
)
jest.mock(
  '@/components/app/layout',
  () => ({
    __esModule: true,
    default: ({children}) => children,
  }),
  {virtual: true},
)
jest.mock('@/lib/products', () => ({getProduct: jest.fn()}), {virtual: true})
jest.mock(
  '@/trpc/trpc.client',
  () => ({
    trpc: {
      purchaseUserTransfer: {forPurchaseId: {useQuery: () => ({data: []})}},
    },
  }),
  {virtual: true},
)
jest.mock(
  '@/purchase-transfer/purchase-transfer',
  () => ({Transfer: () => null}),
  {virtual: true},
)
jest.mock(
  '../../../../packages/create-skill-app/templates/next/src/pages/api/skill/[...skillRecordings]',
  () => {
    const stripe = {getPaidCheckoutReturn: jest.fn()}
    return {paymentOptions: {providers: {stripe}, getProvider: () => stripe}}
  },
  {virtual: true},
)

jest.mock(
  '@/pages/invoices',
  () =>
    jest.requireActual(
      '../../../../packages/create-skill-app/templates/next/src/pages/invoices',
    ),
  {virtual: true},
)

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
  getSdk.mockReturnValue({
    getPurchaseForStripeCharge: jest.fn().mockResolvedValue({
      id: 'fixture-purchase',
      userId: 'fixture-owner',
      merchantSession: {identifier: 'fixture-checkout'},
      productId: 'fixture-product',
      merchantChargeId: 'fixture-invoice',
      totalAmount: {toNumber: () => 132.47},
      createdAt: new Date(2025, 4, 23, 12),
      privateFixtureField: 'keep-server-side',
    }),
  })
  paymentOptions.providers.stripe.getPaidCheckoutReturn.mockResolvedValue({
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

test.each([null, {sub: 'other-user'}])(
  'a paid return grants only the invoice link and thank-you content to a non-owner (%j)',
  async (token) => {
    getToken.mockResolvedValue(token)
    const result = await load()
    expect(getSdk().getPurchaseForStripeCharge).toHaveBeenCalledWith(
      'fixture-charge',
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
  paymentOptions.providers.stripe.getPaidCheckoutReturn.mockResolvedValue(null)
  await expect(load()).resolves.toStrictEqual({notFound: true})
  expect(getSdk).not.toHaveBeenCalled()
})
