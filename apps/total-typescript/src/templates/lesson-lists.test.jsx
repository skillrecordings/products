import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpc} from '@/trpc/trpc.client'
import BonusTemplate from './bonus-template'
import TutorialTemplate from './tutorial-template'
import WorkshopTemplate from './workshop-template'

jest.mock('@/trpc/trpc.client', () => {
  const nothing = {useQuery: () => ({})}
  return {
    trpc: {
      moduleProgress: {bySlug: {useQuery: jest.fn()}},
      modules: {rules: nothing},
      purchases: {getPurchaseByProductId: nothing},
      pricing: {propsForCommerce: nothing},
    },
  }
})
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('next/image', () => () => null)
jest.mock('../../public/matt-pocock.jpg', () => '')
jest.mock('../../public/assets/landing/bg-divider-3.png', () => '')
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
jest.mock('@skillrecordings/skill-lesson/video/collection', () => {
  const Show = ({children}) => <>{children}</>
  return {
    Root: Show,
    Metadata: () => null,
    Sections: Show,
    Section: Show,
    Lessons: Show,
    Lesson: () => <div>a lesson</div>,
  }
})
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/use-coupon', () => ({
  useCoupon: () => ({}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({
    PriceCheckProvider: () => null,
    usePriceCheck: () => ({}),
  }),
)
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  Pricing: () => null,
}))

const module = {
  title: 'Module',
  moduleType: 'workshop',
  slug: {current: 'module'},
  lessons: [{slug: 'one'}],
  resources: [{_type: 'lesson', slug: 'one'}],
  product: {title: 'Product', state: 'active', modules: []},
}

describe.each([
  ['bonus', BonusTemplate, 'bonus'],
  ['tutorial', TutorialTemplate, 'tutorial'],
  ['workshop', WorkshopTemplate, 'workshop'],
])('the %s page', (_name, Template, prop) => {
  // one in the sections, one in the list without sections
  test.each([
    ['success', 2],
    ['error', 2],
    ['loading', 0],
  ])('when progress is %s, %d lists have lessons', (status, count) => {
    jest.mocked(trpc.moduleProgress.bySlug.useQuery).mockReturnValue({status})
    render(<Template {...{[prop]: module}} />)
    expect(screen.queryAllByText('a lesson')).toHaveLength(count)
  })
})
