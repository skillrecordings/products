import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {trpc} from '@/trpc/trpc.client'
import {ModuleTemplate} from './module-template'

jest.mock('@/trpc/trpc.client', () => {
  const nothing = {useQuery: () => ({status: 'success'})}
  return {
    trpc: {
      modules: {rules: {useQuery: jest.fn()}},
      moduleProgress: {bySlug: nothing},
      pricing: {propsForCommerce: nothing},
    },
  }
})
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('@/components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('@/components/workshop-app', () => ({
  WorkshopAppBanner: () => null,
}))
jest.mock('@/lib/workshops', () => ({}))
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
  return renderToStaticMarkup(<ModuleTemplate module={workshop} />)
}

test('offers to sell when the rules say no', () => {
  const page = show({status: 'success', data: []})
  expect(page).toContain('buy this')
  expect(page).toContain('Preview workshop')
})

test('does not sell to someone who may own it when the rules failed', () => {
  const page = show({status: 'error'})
  expect(page).not.toContain('buy this')
  expect(page).toContain('Start Learning')
})
