import * as React from 'react'
import {render, screen} from '@testing-library/react'
import ProductTemplate from './product-template'

jest.mock('trpc/trpc.client', () => ({
  trpc: {pricing: {propsForCommerce: {useQuery: () => ({})}}},
}))
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next/image', () => ({alt}) => <span>picture of {alt}</span>)
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('components/contributor-bio', () => () => null)
jest.mock('@skillrecordings/skill-lesson/markdown/mdx', () => () => null)
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/use-coupon', () => ({
  useCoupon: () => ({}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({PriceCheckProvider: ({children}) => <>{children}</>}),
)
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  Pricing: () => <div>price box</div>,
}))

const show = (state, notForSale) =>
  render(
    <ProductTemplate
      product={{productId: 'product', title: 'Product', state}}
      notForSale={notForSale}
    />,
  )

test.each([
  ['active', null],
  ['active', undefined],
  ['archived', null],
  ['unavailable', null],
])('a product that has a price keeps its box when %s', (state, notForSale) => {
  show(state, notForSale)
  expect(screen.getByText('price box')).toBeTruthy()
  expect(
    screen.getByText('picture of 30-Day Money Back Guarantee'),
  ).toBeTruthy()
  expect(screen.queryByText(/right now/)).toBeNull()
})

test('a product without a price leads to the bundle it is part of', () => {
  show('active', {partOf: {title: 'The Bundle', slug: 'bundle'}})
  expect(screen.queryByText('price box')).toBeNull()
  expect(screen.queryByText(/Guarantee/)).toBeNull()
  expect(screen.getByText(/right now/).textContent).toBe(
    "Product isn't sold on its own right now. It's part of The Bundle.",
  )
  expect(screen.getByText('The Bundle').getAttribute('href')).toBe(
    '/products/bundle',
  )
})

test('a product without a price or a bundle just says so', () => {
  show('unavailable', {partOf: null})
  expect(screen.queryByText('price box')).toBeNull()
  expect(screen.getByText(/right now/).textContent).toBe(
    "Product isn't for sale right now.",
  )
})
