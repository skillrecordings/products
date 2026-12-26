import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpcSkillLessons} from '@skillrecordings/skill-lesson/utils/trpc-skill-lessons'
import PurchasePage from '../pages/purchase'

let mockQuery
jest.mock('next/router', () => ({
  useRouter: () => ({query: mockQuery, asPath: '/purchase'}),
}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@/lib/products', () => ({getProduct: jest.fn()}))
jest.mock('@/components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('@skillrecordings/ui', () => ({Skeleton: () => null}))
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  formatUsd: (price) => ({dollars: String(price), cents: '00'}),
  getFirstPPPCoupon: (coupons = []) =>
    coupons.find(({type}) => type === 'ppp') || null,
}))
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/use-coupon', () => ({
  useCoupon: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => ({
  trpcSkillLessons: {
    pricing: {
      propsForCommerce: {useQuery: () => ({data: {userId: 'user'}})},
      formatted: {useQuery: jest.fn()},
    },
  },
}))

const region = {id: 'region', type: 'ppp'}
const offered = [region]
const none = []
let ownsRegional
let saleBeatsRegional

beforeEach(() => {
  ownsRegional = false
  saleBeatsRegional = false
  trpcSkillLessons.pricing.formatted.useQuery.mockImplementation(
    ({productId, merchantCoupon}, {onSuccess} = {}) => {
      const isLift = ownsRegional && productId === 'course'
      const mayHaveRegional =
        !isLift && !(saleBeatsRegional && productId === 'course')
      const isRegional = !isLift && merchantCoupon?.type === 'ppp'
      // The real one refuses it.
      if (merchantCoupon === null) throw new Error('not a coupon')
      const data = {
        id: productId,
        calculatedPrice: isRegional ? 50 : 200,
        availableCoupons: mayHaveRegional ? offered : none,
        ...(isRegional && {appliedMerchantCoupon: region}),
        ...(ownsRegional && {upgradeFromPurchase: {productId: 'course'}}),
      }
      React.useEffect(() => onSuccess?.(data), [merchantCoupon?.id])
      return {status: 'success', data}
    },
  )
})

const show = (query) => {
  mockQuery = {productId: 'course', quantity: '1', ...query}
  const {container} = render(
    <PurchasePage
      product={{
        productId: 'course',
        title: 'Course',
        upgradableTo: {productId: 'bundle', title: 'Bundle', modules: []},
      }}
    />,
  )
  return Object.fromEntries(
    [...container.querySelectorAll('form')].map((form) => {
      const {searchParams} = new URL(
        form.getAttribute('action'),
        'https://site.test',
      )
      return [searchParams.get('productId'), searchParams.get('couponId')]
    }),
  )
}

test('gives the regional price to someone new', () => {
  expect(show({ppp: 'true'})).toEqual({bundle: 'region', course: 'region'})
  expect(screen.getByText('1 Regional Seat')).toBeTruthy()
})

test('gives the ordinary price to someone who asks for no other', () => {
  expect(show({})).toEqual({bundle: null, course: null})
  expect(screen.getByText('1 Seat')).toBeTruthy()
})

test('offers no second regional license, and still a regional bundle', () => {
  ownsRegional = true
  expect(show({ppp: 'true'})).toEqual({bundle: 'region', course: null})
  expect(screen.getByText('1 Seat')).toBeTruthy()
})

test('offers a regional bundle only to someone who asks for one', () => {
  ownsRegional = true
  expect(show({})).toEqual({bundle: null, course: null})
})

test('keeps a sale that is better than the regional price', () => {
  saleBeatsRegional = true
  expect(show({ppp: 'true'})).toEqual({bundle: null, course: null})
})
