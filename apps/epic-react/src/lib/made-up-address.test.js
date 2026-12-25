/** @jest-environment node */
const mockFetch = jest.fn()

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: (...args) => mockFetch(...args)},
}))
jest.mock('@/utils/sanity-client', () => ({
  sanityClient: {fetch: (...args) => mockFetch(...args)},
}))
jest.mock('@sentry/nextjs', () => ({captureMessage: jest.fn()}))
// Only the data functions matter here, so leave out what draws the page.
for (const file of [
  '@/templates/bonus-template',
  '@/templates/exercise-template',
  '@/templates/module-template',
  '@/templates/tutorial-template',
  '@/utils/mdx',
  '@kentcdodds/md-temp',
  '@skillrecordings/skill-lesson/hooks/use-lesson',
  '@skillrecordings/skill-lesson/hooks/use-video-resource',
  '@skillrecordings/skill-lesson/markdown/serialize-mdx',
  '@skillrecordings/skill-lesson/video/module-progress',
  'next-mdx-remote/serialize',
]) {
  jest.mock(file, () => ({}))
}

const realModule = {
  _id: 'module',
  _type: 'module',
  _createdAt: '2026-01-01',
  _updatedAt: '2026-01-01',
  moduleType: 'bonus',
  title: 'Module',
  description: 'About it',
  state: 'published',
  slug: {current: 'real'},
  image: null,
  body: null,
  resources: [],
  sections: [],
}

/** Sanity holds the module and nothing else, and refuses an unset parameter. */
const sanityHolds = (found) =>
  mockFetch.mockImplementation(async (query, params) => {
    if (Object.values(params ?? {}).includes(undefined)) {
      throw Object.assign(new Error('unset parameter'), {statusCode: 400})
    }
    return query.includes('_type == "module"') ? found : null
  })

const notFound = {notFound: true, revalidate: 60}

const lessonPages = [
  ['tutorial lesson', () => import('../pages/tutorials/[module]/[lesson]')],
  [
    'tutorial solution',
    () => import('../pages/tutorials/[module]/[lesson]/solution'),
  ],
  ['workshop lesson', () => import('../pages/workshops/[module]/[lesson]')],
  [
    'workshop solution',
    () => import('../pages/workshops/[module]/[lesson]/solution'),
  ],
  ['bonus lesson', () => import('../pages/bonuses/[module]/[lesson]')],
]
const modulePages = [
  ['tutorial', () => import('../pages/tutorials/[module]')],
  ['workshop', () => import('../pages/workshops/[module]')],
  ['bonus', () => import('../pages/bonuses/[module]')],
]

test.each(lessonPages)('a made-up %s is not found', async (_name, load) => {
  sanityHolds(realModule)
  const {getStaticProps} = await load()
  const params = {module: 'real', lesson: 'made-up'}
  await expect(getStaticProps({params})).resolves.toEqual(notFound)
})

test.each([...lessonPages, ...modulePages])(
  'a %s in a made-up module is not found',
  async (_name, load) => {
    sanityHolds(null)
    const {getStaticProps} = await load()
    const params = {module: 'made-up', lesson: 'made-up'}
    await expect(getStaticProps({params})).resolves.toEqual(notFound)
  },
)

test.each(lessonPages)(
  'a %s Sanity cannot serve fails',
  async (_name, load) => {
    mockFetch.mockRejectedValue(new Error('busy'))
    const {getStaticProps} = await load()
    const params = {module: 'real', lesson: 'real'}
    await expect(getStaticProps({params})).rejects.toThrow('busy')
  },
)
