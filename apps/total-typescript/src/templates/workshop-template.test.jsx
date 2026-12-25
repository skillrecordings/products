import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpc} from '@/trpc/trpc.client'
import WorkshopTemplate from './workshop-template'

jest.mock('@/trpc/trpc.client', () => {
  const nothing = {useQuery: () => ({status: 'success'})}
  return {
    trpc: {
      modules: {rules: {useQuery: jest.fn()}},
      moduleProgress: {bySlug: nothing},
      purchases: {getPurchaseByProductId: nothing},
      pricing: {propsForCommerce: nothing},
    },
  }
})
jest.mock('next/image', () => () => null)
jest.mock('../../public/matt-pocock.jpg', () => '')
jest.mock('../../public/assets/landing/bg-divider-3.png', () => '')
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('@/components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('@/components/mdx', () => ({}))
jest.mock('@/testimonials', () => () => null)
jest.mock('@/certificate/module-certificate', () => () => null)
jest.mock('@skillrecordings/next-seo', () => ({CourseJsonLd: () => null}))
jest.mock('@skillrecordings/skill-lesson/markdown/mdx', () => () => null)
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock(
  '@skillrecordings/skill-lesson/video/reset-progress',
  () => () => null,
)
jest.mock('@skillrecordings/skill-lesson/video/collection', () => ({
  Root: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/use-coupon', () => ({
  useCoupon: () => ({}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({
    PriceCheckProvider: ({children}) => <>{children}</>,
    usePriceCheck: () => ({}),
  }),
)
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  Pricing: () => <div>buy this</div>,
}))

const workshop = {
  title: 'Workshop',
  moduleType: 'workshop',
  slug: {current: 'workshop'},
  lessons: [{slug: 'one'}],
  product: {title: 'Product', state: 'active', modules: []},
}
const show = (rules) => {
  jest.mocked(trpc.modules.rules.useQuery).mockReturnValue(rules)
  render(<WorkshopTemplate workshop={workshop} />)
}

test('offers to sell when the rules say no', () => {
  show({status: 'success', data: []})
  expect(screen.getByText('Get Access')).toBeTruthy()
})

test('does not sell to someone who may own it when the rules failed', () => {
  show({status: 'error'})
  expect(screen.queryByText('Purchased')).toBeNull()
  expect(screen.queryByText('Get Access')).toBeNull()
  expect(screen.getByText('Start Learning')).toBeTruthy()
})
