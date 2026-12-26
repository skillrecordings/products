import * as React from 'react'
import {render, screen} from '@testing-library/react'
import PurchasedProductTemplate from './purchased-product-template'

jest.mock('trpc/trpc.client', () => {
  const nothing = {useQuery: () => ({})}
  return {
    trpc: {
      purchaseUserTransfer: {forPurchaseId: nothing},
      pricing: {formatted: nothing},
      purchases: {getPurchaseById: nothing},
      invoices: {getChargeDetails: nothing},
    },
  }
})
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next/image', () => ({alt}) => <span>picture of {alt}</span>)
jest.mock('next-auth/react', () => ({useSession: () => ({})}))
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('react-markdown', () => () => null)
jest.mock('react-hot-toast', () => ({}))
jest.mock('@mux/mux-player-react', () => () => null)
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('hooks/use-bonuses', () => ({
  useBonuses: () => ({availableBonuses: []}),
}))
jest.mock('purchase-transfer/purchase-transfer', () => ({}))
jest.mock('@skillrecordings/skill-lesson/team', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/buy-more-seats', () => () => (
  <div>more seats</div>
))
jest.mock('@skillrecordings/skill-lesson/team/claimed-team-seats', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  ModuleProgressProvider: ({children}) => <>{children}</>,
  useModuleProgress: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({usePriceCheck: () => ({})}),
)

const image = {url: 'https://example.test/image.png'}
const workshop = {
  slug: 'workshop',
  title: 'The workshop',
  moduleType: 'workshop',
  state: 'published',
  image,
}
const bonus = {...workshop, slug: 'talks', title: 'Talks', moduleType: 'bonus'}
const date = {slug: 'date', title: 'The date', state: 'published', image: null}
const draft = {...workshop, slug: 'draft', title: 'A draft', state: 'draft'}
const listed = {...draft, slug: 'listed', title: 'Listed', state: 'list-only'}

const show = (type, modules, notForSale) => {
  const purchase = {
    id: 'purchase',
    productId: 'product',
    status: 'Valid',
    bulkCoupon: null,
    createdAt: '2024-03-07T12:00:00.000Z',
    totalAmount: 200,
    product: {name: 'Product'},
  }
  render(
    <PurchasedProductTemplate
      product={{productId: 'product', title: 'Product', type, modules}}
      purchases={[purchase]}
      notForSale={notForSale}
    />,
  )
  return screen
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href'))
    .filter((href) => href !== '/products')
}

test('a live event links to the workshops that came of it', () => {
  expect(show('live', [date, workshop, bonus, draft, null])).toEqual([
    '/workshops/workshop',
    '/bonuses/talks',
  ])
  expect(screen.getByText('Workshops')).toBeTruthy()
  expect(screen.queryByText('The date')).toBeNull()
})

test.each([
  ['only its dates', [date]],
  ['only a draft', [draft]],
  ['nothing', []],
  ['no list', null],
])('a live event with %s shows no workshops', (_, modules) => {
  expect(show('live', modules)).toEqual([])
  expect(screen.queryByText('Workshops')).toBeNull()
})

test('a self-paced product still links to everything it lists', () => {
  expect(show('self-paced', [workshop, listed])).toEqual([
    '/workshops/workshop',
    '/workshops/listed',
  ])
})

test('a workshop without a picture still shows', () => {
  expect(show('live', [{...workshop, image: null}])).toEqual([
    '/workshops/workshop',
  ])
  expect(screen.queryByText('picture of The workshop')).toBeNull()
})

test.each([
  ['can be bought', null, 1],
  ['could not be checked', undefined, 1],
  ["can't be bought", {partOf: null}, 0],
])('when a product %s, seats are offered to match', (_, notForSale, offers) => {
  expect(show('self-paced', [workshop], notForSale)).toEqual([
    '/workshops/workshop',
  ])
  expect(screen.queryAllByText('more seats')).toHaveLength(offers)
  expect(screen.queryAllByText('Buy more seats')).toHaveLength(offers)
  expect(screen.getByText('Invoices')).toBeTruthy()
})
