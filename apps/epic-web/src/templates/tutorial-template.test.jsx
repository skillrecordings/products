import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpc} from 'trpc/trpc.client'
import TutorialTemplate from './tutorial-template'

jest.mock('trpc/trpc.client', () => ({
  trpc: {
    moduleProgress: {bySlug: {useQuery: jest.fn()}},
    pricing: {propsForCommerce: {useQuery: () => ({})}},
  },
}))
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('components/app/layout', () => ({children}) => <>{children}</>)
jest.mock('components/resource-contributor', () => () => null)
jest.mock('testimonials', () => () => null)
jest.mock('@skillrecordings/next-seo', () => ({CourseJsonLd: () => null}))
jest.mock('@skillrecordings/skill-lesson/markdown/mdx', () => () => null)
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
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
  () => ({PriceCheckProvider: () => null}),
)
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({
  Pricing: () => null,
}))

const lessonsShownWhen = (status) => {
  jest.mocked(trpc.moduleProgress.bySlug.useQuery).mockReturnValue({status})
  render(
    <TutorialTemplate
      tutorial={{
        title: 'Tutorial',
        moduleType: 'tutorial',
        slug: {current: 'tutorial'},
        lessons: [{slug: 'one'}],
      }}
    />,
  )
  // one in the sections, one in the list without sections
  return screen.queryAllByText('a lesson').length
}

test.each([
  ['success', 2],
  ['error', 2],
  ['loading', 0],
])('when progress is %s, %d lists have lessons', (status, count) => {
  expect(lessonsShownWhen(status)).toBe(count)
})
