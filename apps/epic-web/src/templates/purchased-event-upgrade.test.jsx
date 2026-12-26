import * as React from 'react'
import {render, screen} from '@testing-library/react'
import Purchased from './purchased-event-template'

jest.mock('../trpc/trpc.client', () => {
  const answer = (data) => ({useQuery: () => ({data, status: 'success'})})
  return {
    trpc: {
      purchaseUserTransfer: {forPurchaseId: answer([])},
      pricing: {
        formatted: answer({
          id: 'product',
          quantity: 1,
          upgradeFromPurchaseId: 'regional',
        }),
      },
      purchases: {getPurchaseById: answer({status: 'Restricted'})},
      invoices: {getChargeDetails: answer()},
    },
  }
})
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next/image', () => () => null)
jest.mock('next-auth/react', () => ({useSession: () => ({})}))
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('react-markdown', () => () => null)
jest.mock('@mux/mux-player-react', () => () => null)
jest.mock('react-hot-toast', () => ({}))
jest.mock('hooks/use-bonuses', () => ({
  useBonuses: () => ({availableBonuses: []}),
}))
jest.mock('templates/event-template', () => ({EventDetails: () => null}))
jest.mock('components/contributor-bio', () => () => null)
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('purchase-transfer/purchase-transfer', () => ({}))
jest.mock('@skillrecordings/skill-lesson/team', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/buy-more-seats', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/claimed-team-seats', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({}))
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  PriceDisplay: () => null,
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({usePriceCheck: () => ({})}),
)

test('the upgrade to a full license says who is buying', () => {
  render(
    <Purchased
      userId="buyer"
      product={{productId: 'product', title: 'Product', modules: []}}
      event={{title: 'Event'}}
      purchases={[
        {
          id: 'regional',
          productId: 'product',
          status: 'Restricted',
          bulkCoupon: null,
          createdAt: '2024-03-07T12:00:00.000Z',
          totalAmount: 100,
          product: {name: 'Product'},
        },
      ]}
    />,
  )
  const {action} = screen.getByText('Upgrade to full license').closest('form')
  const asked = new URL(action).searchParams
  expect(asked.get('userId')).toBe('buyer')
  expect(asked.get('upgradeFromPurchaseId')).toBe('regional')
})
