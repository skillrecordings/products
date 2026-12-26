import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpc} from 'trpc/trpc.client'
import WorkshopTemplate from './workshop-template'

jest.mock('trpc/trpc.client', () => {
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
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('components/resource-contributor', () => () => null)
jest.mock('certificate/module-certificate', () => () => null)
jest.mock('certificate/certificate-form', () => () => null)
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
  Pricing: ({product, allowPurchase}) => (
    <>
      <div>{allowPurchase ? 'buy this' : 'nothing to buy'}</div>
      <div>{product.title}</div>
    </>
  ),
}))

const workshop = {
  title: 'Workshop',
  moduleType: 'workshop',
  slug: {current: 'workshop'},
  lessons: [{slug: 'one'}],
  product: {title: 'Product', state: 'active', modules: []},
}
const show = (rules, product = workshop.product) => {
  jest.mocked(trpc.modules.rules.useQuery).mockReturnValue(rules)
  render(<WorkshopTemplate workshop={{...workshop, product}} />)
}
const no = {status: 'success', data: []}
const bundle = {title: 'Bundle', state: 'active', modules: []}

test('offers to sell when the rules say no', () => {
  show({status: 'success', data: []})
  expect(screen.getByText('buy this')).toBeTruthy()
  expect(screen.getByText('Get Access')).toBeTruthy()
})

test.each(['active', 'unavailable'])(
  'offers the bundle when the workshop alone is %s',
  (state) => {
    show(no, {title: 'Product', state, modules: [], upgradableTo: bundle})
    expect(screen.getByText('Bundle')).toBeTruthy()
    expect(screen.queryByText('Product')).toBeNull()
    expect(screen.getByText('Get Access')).toBeTruthy()
  },
)

test.each([
  ['nothing else has it', undefined],
  ['the bundle is not for sale either', {...bundle, state: 'unavailable'}],
])('offers nothing that is not for sale when %s', (_name, upgradableTo) => {
  show(no, {title: 'Product', state: 'unavailable', modules: [], upgradableTo})
  expect(screen.queryByText(/buy/)).toBeNull()
  expect(screen.queryByText('Get Access')).toBeNull()
})

test('does not sell to someone who may own it when the rules failed', () => {
  show({status: 'error'})
  expect(screen.queryByText('buy this')).toBeNull()
  expect(screen.queryByText('Get Access')).toBeNull()
  expect(screen.getByText('Start Learning')).toBeTruthy()
})
