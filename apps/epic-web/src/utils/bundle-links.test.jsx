import * as React from 'react'
import {render} from '@testing-library/react'
import {BlockedOverlay} from '@skillrecordings/skill-lesson/video/video-overlays'
import {Pricing} from '@skillrecordings/skill-lesson/path-to-purchase/pricing'

jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next/link', () => ({children, href}) => (
  <a href={typeof href === 'string' ? href : JSON.stringify(href)}>
    {children}
  </a>
))
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('react-markdown', () => () => null)
jest.mock('react-wrap-balancer', () => ({children}) => <>{children}</>)
jest.mock('@skillrecordings/skill-lesson/portable-text', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  useMuxPlayer: () => ({ability: {can: () => false}}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  useVideoResource: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: () => ({lesson: {}, module: {moduleType: 'workshop'}}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-convertkit', () => ({
  useConvertkit: () => ({}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({usePriceCheck: () => ({addPrice: () => {}})}),
)
jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => {
  const nothing = {useQuery: () => ({status: 'success'})}
  const router = new Proxy({}, {get: () => nothing})
  return {trpcSkillLessons: new Proxy({}, {get: () => router})}
})

const modules = (slug) => [
  {title: 'W', moduleType: 'workshop', state: 'published', slug: slug('w')},
  {title: 'T', moduleType: 'tutorial', state: 'published', slug: slug('t')},
  {title: 'B', moduleType: 'bonus', state: 'published', slug: slug('b')},
]
const slugs = [
  ['plain slugs', (slug) => slug],
  ['slugs as Sanity stores them', (current) => ({_type: 'slug', current})],
]
const links = ({container}) =>
  [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))

test.each(slugs)(
  'the box over a locked video links to the bundle with %s',
  (_name, slug) => {
    const bundle = {title: 'Bundle', modules: modules(slug)}
    const course = {title: 'Course', modules: [], upgradableTo: bundle}
    expect(links(render(<BlockedOverlay product={course} />))).toEqual([
      '/workshops/w',
      '/tutorials/t',
      '/bonuses/b',
    ])
  },
)

test.each(slugs)('the price list links to a bundle with %s', (_name, slug) => {
  const bundle = {title: 'Bundle', modules: modules(slug), features: []}
  const found = links(render(<Pricing product={bundle} purchased />))
    .filter((href) => href.startsWith('{'))
    .map((href) => JSON.parse(href).query.slug)
  expect(found).toEqual(['w', 't', 'b'])
})
