import {evaluate, parse} from 'groq-js'
import {sanityClient} from '../utils/sanity-client'
import {getProductBySlug} from './products.server'

jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))

const lesson = (_id: string) => ({
  _id,
  _type: 'interview',
  _rev: 'rev',
  _updatedAt: '2024-01-01T00:00:00Z',
  title: `Title of ${_id}`,
  description: `About ${_id}`,
  body: `Text of ${_id}`,
  slug: {current: _id},
  resources: [{_type: 'reference', _ref: 'video'}],
})

const dataset = [
  {
    _id: 'product',
    _type: 'product',
    title: 'Bundle',
    slug: {current: 'bundle'},
    modules: [{_ref: 'talks'}, {_ref: 'workshop'}],
  },
  {
    _id: 'talks',
    _type: 'module',
    moduleType: 'bonus',
    title: 'Talks',
    slug: {current: 'talks'},
    contributors: [{role: 'instructor', contributor: {_ref: 'teacher'}}],
    resources: [{_ref: 'talk'}],
  },
  {
    _id: 'workshop',
    _type: 'module',
    moduleType: 'workshop',
    title: 'Workshop',
    slug: {current: 'workshop'},
    resources: [{_ref: 'section'}],
  },
  {
    _id: 'section',
    _type: 'section',
    title: 'Section',
    slug: {current: 'section'},
    resources: [{_ref: 'lesson'}],
  },
  lesson('talk'),
  lesson('lesson'),
  {
    _id: 'teacher',
    _type: 'contributor',
    name: 'Tess Teacher',
    bio: 'Teaches',
    picture: {_type: 'image', asset: {_ref: 'photo'}, alt: 'Tess'},
    slug: {current: 'tess'},
    userId: 'account-of-tess',
    slackChannel: 'C0',
  },
  {
    _id: 'photo',
    _type: 'sanity.imageAsset',
    url: 'https://images.example.test/tess.png',
  },
]

beforeEach(() => {
  jest
    .mocked(sanityClient.fetch)
    .mockImplementation(async (query: string, params?: any) =>
      (await evaluate(parse(query, {params}), {dataset, params})).get(),
    )
})

it('lists what is in a product, and none of its text', async () => {
  const product = await getProductBySlug('bundle')
  const [talks, workshop] = product.modules
  const item = (id: string) => ({
    _id: id,
    _type: 'interview',
    _updatedAt: '2024-01-01T00:00:00Z',
    title: `Title of ${id}`,
    description: `About ${id}`,
    slug: id,
  })
  expect(talks.lessons).toEqual([item('talk')])
  expect(workshop.sections[0].lessons).toEqual([
    {...item('lesson'), solution: null},
  ])
  expect(JSON.stringify(product)).not.toContain('Text of')
})

it('has what the page says about a teacher, and no more', async () => {
  const product = await getProductBySlug('bundle')
  expect(product.modules[0].instructors).toEqual([
    {
      _id: 'teacher',
      name: 'Tess Teacher',
      bio: 'Teaches',
      picture: {url: 'https://images.example.test/tess.png', alt: 'Tess'},
      slug: 'tess',
    },
  ])
})
