/** @jest-environment node */
import {getCaseStudy} from './case-studies'
import {getPodcastEpisode, getPodcastSeason} from './podcast'

const mockFetch = jest.fn()

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: (...args) => mockFetch(...args)},
}))
jest.mock('../utils/sanity-client', () => ({
  sanityClient: {fetch: (...args) => mockFetch(...args)},
}))
jest.mock('lib/case-studies', () => jest.requireActual('./case-studies'), {
  virtual: true,
})
jest.mock('lib/podcast', () => jest.requireActual('./podcast'), {virtual: true})
jest.mock('templates/case-study-template', () => () => null, {virtual: true})
jest.mock('templates/podcast-episode-template', () => () => null, {
  virtual: true,
})
jest.mock('components/layout', () => () => null, {virtual: true})
jest.mock('components/podcast-parallax-images', () => () => null, {
  virtual: true,
})
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () =>
  jest.fn(),
)

for (const picture of [
  'assets/podcast/google.svg',
  'assets/podcast/spotify.svg',
  'assets/podcast/apple.svg',
  'assets/podcast/vinyl@2x.png',
  'assets/tentacle@2x.png',
  'joel-hooks.jpg',
]) {
  jest.mock(`../../public/${picture}`, () => 'picture')
}

const pages = [
  ['partner', () => import('../pages/partners/[slug]'), getCaseStudy],
  [
    'podcast season',
    () => import('../pages/podcast/[podcastSeason]'),
    getPodcastSeason,
  ],
  [
    'podcast episode',
    () => import('../pages/podcast/[podcastSeason]/[podcastEpisode]'),
    getPodcastEpisode,
  ],
]
const params = {
  slug: 'made-up',
  podcastSeason: 'made-up',
  podcastEpisode: 'made-up',
}

test.each(pages)('a made-up %s is not found', async (_name, load, read) => {
  const {getStaticProps: page} = await load()
  mockFetch.mockResolvedValue(null)
  await expect(read('made-up')).resolves.toBeNull()
  await expect(page({params})).resolves.toEqual({
    notFound: true,
    revalidate: 60,
  })
})

test.each(pages)('a %s Sanity cannot serve fails', async (_name, load) => {
  const {getStaticProps: page} = await load()
  mockFetch.mockRejectedValue(new Error('busy'))
  await expect(page({params})).rejects.toThrow('busy')
})
