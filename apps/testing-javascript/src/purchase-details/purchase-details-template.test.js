import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import PurchaseDetailsTemplate from './purchase-details-template'
import PurchasesIndexTemplate from './purchases-index-template'

jest.mock('@/components/layout', () => ({
  __esModule: true,
  default: ({children}) => children,
}))
jest.mock('@/trpc/trpc.client', () => ({
  trpc: {
    abilities: {getAbilities: {useQuery: () => ({data: []})}},
    purchaseUserTransfer: {forPurchaseId: {useQuery: () => ({data: []})}},
  },
}))
jest.mock('@/purchase-transfer/purchase-transfer', () => ({
  Transfer: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/team', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/buy-more-seats', () => () => null)

const epicReact = {id: 'test-epic-react-v1', name: 'Epic React Pro (v1)'}
const legacyPurchase = {
  id: 'test-purchase',
  productId: epicReact.id,
  product: epicReact,
  status: 'Valid',
  bulkCoupon: null,
  merchantChargeId: null,
  userId: 'test-user',
  totalAmount: 100,
  createdAt: '2020-09-28T00:00:00Z',
}

it('keeps the legacy purchase linked to its purchase details', () => {
  const markup = renderToStaticMarkup(
    <PurchasesIndexTemplate purchases={[legacyPurchase]} />,
  )
  expect(markup).toContain('href="/purchases/test-purchase"')
  expect(markup).toContain(epicReact.name)
})

it.each([null, {image: null}])(
  'renders legacy purchase details when the Sanity product or image is missing (%j)',
  (sanityProduct) => {
    const markup = renderToStaticMarkup(
      <PurchaseDetailsTemplate
        product={epicReact}
        purchase={legacyPurchase}
        sanityProduct={sanityProduct}
      />,
    )
    expect(markup).toContain(epicReact.name)
    expect(markup).toContain('Amount paid')
    expect(markup).not.toContain('<img')
  },
)

it('still shows artwork for purchases with a configured image', () => {
  const markup = renderToStaticMarkup(
    <PurchaseDetailsTemplate
      product={epicReact}
      purchase={legacyPurchase}
      sanityProduct={{image: {url: '/test-product.png'}}}
    />,
  )
  expect(markup).toContain('<img')
  expect(markup).toContain('test-product.png')
})
