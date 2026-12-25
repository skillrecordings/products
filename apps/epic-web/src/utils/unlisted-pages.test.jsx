import * as React from 'react'
import {render} from '@testing-library/react'
import ArticleTemplate from 'templates/article-template'
import TipTemplate from 'templates/tip-template'

// The templates and the layout are real. What they show around the text isn't.
jest.mock('@skillrecordings/next-seo', () => ({
  ArticleJsonLd: () => null,
  VideoJsonLd: () => null,
  NextSeo: ({noindex}) => <i>{noindex ? 'noindex' : 'index'}</i>,
}))
jest.mock('trpc/trpc.client', () => ({
  trpc: {tipResources: {bySlug: {useQuery: () => ({})}}},
}))
jest.mock('next/router', () => ({useRouter: () => ({query: {}, asPath: '/'})}))
jest.mock('pages/tips', () => ({TipTeaser: () => null}))
jest.mock('search-bar', () => () => null)
jest.mock('../search-bar/cmdk.css', () => ({}))
jest.mock('components/app/navigation', () => () => null)
jest.mock('components/app/footer', () => () => null)
jest.mock('components/share', () => () => null)
jest.mock('components/contributor-bio', () => () => null)
jest.mock('components/resource-contributor', () => () => null)
jest.mock('components/primary-newsletter-cta', () => ({
  PrimaryNewsletterCta: () => null,
}))
jest.mock('components/cta/resource-cta', () => ({ResourceCTA: () => null}))
jest.mock('hooks/use-global-banner', () => ({useGlobalBanner: () => ({})}))
jest.mock('utils/analytics', () => ({track: () => {}}))
jest.mock('utils/get-og-image', () => ({getOgImage: () => null}))
jest.mock('remove-markdown', () => (text) => text)
jest.mock('@mux/mux-player-react', () => () => null)
jest.mock('@amplitude/analytics-browser', () => ({}))
jest.mock('@skillrecordings/convertkit-react-ui', () => ({
  SubscribeToConvertkitForm: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/markdown/mdx', () => () => null)
jest.mock('@skillrecordings/skill-lesson/utils/dexie', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/video-transcript', () => ({
  VideoTranscript: () => null,
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-golden-ticket', () => ({
  useGoldenTicket: () => ({RedeemDialogForCoupon: () => null}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-convertkit', () => ({
  useConvertkit: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  VideoProvider: ({children}) => <>{children}</>,
  useMuxPlayer: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  useVideoResource: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-resource-complete', () => ({
  useCompletedResources: () => ({}),
  useResourceComplete: () => ({}),
}))

const item = {
  _id: 'item',
  slug: 'item',
  title: 'Item',
  body: '',
  _createdAt: '2024-01-01T00:00:00Z',
  _updatedAt: '2024-01-01T00:00:00Z',
}
const pages = {
  tip: (visibility) => <TipTemplate tip={{...item, visibility}} tips={[]} />,
  article: (visibility) => <ArticleTemplate article={{...item, visibility}} />,
}

describe.each(Object.keys(pages))('the page of one %s', (name) => {
  it.each([
    ['unlisted', 'noindex'],
    ['public', 'index'],
    [null, 'index'],
    [undefined, 'index'],
  ])('when it is %s, tells search engines %s', (visibility, expected) => {
    const {queryByText} = render(pages[name](visibility))
    expect(queryByText(expected)).not.toBeNull()
  })
})
