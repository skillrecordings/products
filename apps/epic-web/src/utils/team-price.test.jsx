import * as React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
import {Pricing} from '@skillrecordings/skill-lesson/path-to-purchase/pricing'
import {PriceCheckProvider} from '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context'
import BuyMoreSeats from '@skillrecordings/skill-lesson/team/buy-more-seats'
import {trpcSkillLessons} from '@skillrecordings/skill-lesson/utils/trpc-skill-lessons'

jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('react-markdown', () => () => null)
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-convertkit', () => ({
  useConvertkit: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => ({
  trpcSkillLessons: {
    pricing: {formatted: {useQuery: jest.fn()}},
    purchases: {getPurchaseById: {useQuery: jest.fn()}},
    products: {getQuantityAvailableById: {useQuery: () => ({})}},
  },
}))

// The team switch measures itself.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const quotes = trpcSkillLessons.pricing.formatted.useQuery
let isRegionalOwner
const regional = {
  id: 'region',
  type: 'ppp',
  country: 'IN',
  percentageDiscount: 0.5,
}

beforeEach(() => {
  jest.useFakeTimers()
  isRegionalOwner = true
  quotes
    .mockReset()
    .mockImplementation(({productId, quantity, bulk, merchantCoupon}) => ({
      status: 'success',
      data: {
        id: productId,
        quantity,
        unitPrice: 200,
        fullPrice: 200 * quantity,
        calculatedPrice: 200 * quantity,
        bulk: Boolean(bulk) || quantity > 1,
        ...(isRegionalOwner && {upgradeFromPurchaseId: 'regional'}),
        availableCoupons: [regional],
        appliedMerchantCoupon: merchantCoupon,
      },
    }))
  trpcSkillLessons.purchases.getPurchaseById.useQuery.mockImplementation(
    ({purchaseId}) => ({
      data: purchaseId && {productId: 'course', status: 'Restricted'},
    }),
  )
})
afterEach(() => jest.useRealTimers())

const show = () =>
  render(
    <PriceCheckProvider>
      <Pricing
        product={{productId: 'course', name: 'Course', modules: []}}
        purchased={isRegionalOwner}
        userId="user"
        allowPurchase
      />
    </PriceCheckProvider>,
  )
const settle = () => act(() => void jest.advanceTimersByTime(300))
const click = (name) => {
  fireEvent.click(screen.getByRole('button', {name}))
  settle()
}
const order = ({container}) => {
  const path = container.querySelector('form').getAttribute('action')
  const {bulk, quantity, upgradeFromPurchaseId} = Object.fromEntries(
    new URL(path, 'https://site.test').searchParams,
  )
  return {bulk, quantity, upgradeFromPurchaseId}
}
const asked = () => [
  ...new Set(
    quotes.mock.calls.map(([{quantity, bulk}]) =>
      [quantity, bulk && 'team'].filter(Boolean).join(' '),
    ),
  ),
]

test('one seat for themselves is an upgrade', () => {
  expect(order(show())).toEqual({
    bulk: 'false',
    quantity: '1',
    upgradeFromPurchaseId: 'regional',
  })
  expect(screen.getByText('Upgrade Now')).toBeTruthy()
  expect(asked()).toEqual(['1'])
})

test('one seat for a team is asked for and ordered as one', () => {
  const page = show()
  click('For my team')
  expect(screen.queryByText('Upgrade Now')).toBeNull()
  for (let i = 0; i < 4; i++) click('decrease seat quantity by one')
  expect(order(page)).toMatchObject({bulk: 'true', quantity: '1'})
  expect(asked()).toEqual(['1', '5', '4', '3', '2', '1 team'])
  expect(screen.queryByText('Upgrade Now')).toBeNull()

  click('For myself')
  expect(order(page)).toMatchObject({bulk: 'false', quantity: '1'})
  expect(quotes.mock.calls.at(-1)[0]).not.toHaveProperty('bulk')
  expect(screen.getByText('Upgrade Now')).toBeTruthy()
})

test('switching to a team asks for no price it will not show', () => {
  isRegionalOwner = false
  show()
  click('For my team')
  click('For myself')
  expect(asked()).toEqual(['1', '5'])
})

test.each(['For my team', 'the switch'])(
  'picking a team with %s leaves the regional price behind',
  (way) => {
    isRegionalOwner = false
    const page = show()
    const couponOrdered = () =>
      new URL(
        page.container.querySelector('form').getAttribute('action'),
        'https://site.test',
      ).searchParams.get('couponId')
    fireEvent.click(screen.getByRole('checkbox'))
    settle()
    expect(couponOrdered()).toBe('region')

    if (way === 'the switch') fireEvent.click(screen.getByRole('switch'))
    else click(way)
    settle()
    for (let i = 0; i < 4; i++) click('decrease seat quantity by one')
    expect(order(page)).toMatchObject({bulk: 'true', quantity: '1'})
    expect(couponOrdered()).toBeNull()

    click('For myself')
    expect(screen.getByRole('checkbox').checked).toBe(false)
  },
)

test('more seats are always for a team', () => {
  const page = render(<BuyMoreSeats productId="course" userId="user" />)
  for (let i = 0; i < 4; i++) click('decrease seat quantity by one')
  expect(order(page)).toEqual({bulk: 'true', quantity: '1'})
  expect(quotes.mock.calls.every(([{bulk}]) => bulk)).toBe(true)
})
