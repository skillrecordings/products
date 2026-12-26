import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpcSkillLessons} from '@skillrecordings/skill-lesson/utils/trpc-skill-lessons'
import PurchasePage from '../pages/purchase'

let mockQuery
jest.mock('next/router', () => ({
  useRouter: () => ({query: mockQuery, asPath: '/purchase'}),
}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('lib/products', () => ({getProduct: jest.fn()}))
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('components/spinner', () => () => null)
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  Pricing: () => null,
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
let mayHaveRegional

beforeEach(() => {
  trpcSkillLessons.pricing.formatted.useQuery.mockImplementation(
    ({productId, merchantCoupon}, {onSuccess}) => {
      const isRegional = mayHaveRegional && merchantCoupon?.type === 'ppp'
      // The real one refuses it.
      if (merchantCoupon === null) throw new Error('not a coupon')
      const data = {
        id: productId,
        calculatedPrice: isRegional ? 50 : mayHaveRegional ? 200 : 150,
        availableCoupons: mayHaveRegional ? [region] : [],
        ...(isRegional && {appliedMerchantCoupon: region}),
        ...(!mayHaveRegional && {upgradeFromPurchaseId: 'regional'}),
      }
      React.useEffect(() => onSuccess(data), [merchantCoupon?.id])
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
        upgradableTo: [{productId: 'bundle', title: 'Bundle', modules: []}],
      }}
    />,
  )
  const {searchParams} = new URL(
    container.querySelector('form').getAttribute('action'),
    'https://site.test',
  )
  return searchParams.get('couponId')
}

test.each([
  ['a regional license', {ppp: 'true'}, true, 'Regional license', '50'],
  ['a full license', {}, true, 'Full license', '200'],
  [
    'a full license when they have the regional one',
    {ppp: 'true'},
    false,
    'Full license',
    '150',
  ],
])('offers %s', (_, query, regional, license, price) => {
  mayHaveRegional = regional
  const couponId = show(query)
  expect(screen.getByText(new RegExp(license))).toBeTruthy()
  expect(screen.getByText(price)).toBeTruthy()
  expect(couponId).toBe(price === '50' ? 'region' : null)
})
