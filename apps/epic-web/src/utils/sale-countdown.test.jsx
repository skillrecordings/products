import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {Pricing} from '@skillrecordings/skill-lesson/path-to-purchase/pricing'
import {PriceCheckProvider} from '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context'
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
    purchases: {getPurchaseById: {useQuery: () => ({})}},
    products: {getQuantityAvailableById: {useQuery: () => ({})}},
  },
}))

// The team switch measures itself.
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const days = (n) => new Date(Date.now() + n * 86400000 + 60000)
const sale = {percentageDiscount: '0.25', expires: days(2).toISOString()}
const link = {
  merchantCouponId: 'merchant-coupon',
  percentageDiscount: 0.9,
  expires: days(7),
  restrictedToProductId: null,
}

/** The days left that the price box counts down from, in either of its places. */
const daysLeft = (couponFromCode, defaultCoupon, options) => {
  trpcSkillLessons.pricing.formatted.useQuery.mockReturnValue({
    status: 'success',
    data: {
      id: 'course',
      quantity: 1,
      unitPrice: 200,
      fullPrice: 200,
      calculatedPrice: 150,
      availableCoupons: [],
      defaultCoupon,
    },
  })
  const {unmount} = render(
    <PriceCheckProvider>
      <Pricing
        product={{productId: 'course', name: 'Course', modules: []}}
        couponFromCode={couponFromCode}
        options={options}
        allowPurchase
      />
    </PriceCheckProvider>,
  )
  const shown = screen.queryByText(/^\d+ days, /)?.textContent
  unmount()
  return shown && parseInt(shown)
}

describe.each([
  ['its own countdown', {saleCountdownRenderer: undefined}],
  [
    'the countdown a page gives it',
    {
      saleCountdownRenderer: ({coupon}) =>
        coupon ? (
          <p>{`${Math.floor(
            (new Date(coupon.expires) - Date.now()) / 86400000,
          )} days, left`}</p>
        ) : null,
    },
  ],
])('%s', (_, options) => {
  it.each([
    ['is for another product', {restrictedToProductId: 'bundle'}],
    ['is used up', {isUsedUp: true}],
    ['has ended', {isExpired: true, expires: days(-1)}],
  ])('ignores a coupon that %s', (_, coupon) => {
    expect(daysLeft({...link, ...coupon}, sale, options)).toBe(2)
    expect(daysLeft({...link, ...coupon}, undefined, options)).toBeFalsy()
  })

  it.each([
    ['this product', 'course'],
    ['every product', null],
  ])('uses a better coupon for %s', (_, restrictedToProductId) => {
    // A page can ask about other products than the one it shows.
    const coupon = {...link, restrictedToProductId, isValid: false}
    expect(daysLeft(coupon, sale, options)).toBe(7)
    expect(daysLeft(coupon, undefined, options)).toBe(7)
  })

  it('uses the sale when it beats the coupon', () => {
    expect(daysLeft({...link, percentageDiscount: 0.1}, sale, options)).toBe(2)
    expect(daysLeft(undefined, sale, options)).toBe(2)
  })
})
