/** @jest-environment node */
import {createRequire} from 'module'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getProduct} from './products'

const {evaluate, parse} = createRequire(
  require.resolve('@skillrecordings/skill-lesson/utils/sanity-client'),
)('groq-js')

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const dataset = [
  {
    _id: 'product',
    _type: 'product',
    _updatedAt: '',
    _createdAt: '',
    title: 'Bundle',
    productId: 'bundle',
    slug: {current: 'bundle'},
    type: 'self-paced',
    state: 'active',
    image: {url: 'https://images.example.test/bundle.png'},
    features: [],
    modules: [{_ref: 'workshop'}],
  },
  {
    _id: 'workshop',
    _type: 'module',
    title: 'Workshop',
    slug: {current: 'workshop'},
    contributors: [{role: 'instructor', contributor: {_ref: 'teacher'}}],
  },
  {
    _id: 'teacher',
    _type: 'contributor',
    name: 'Tess Teacher',
    bio: 'Teaches',
    picture: {_type: 'image', asset: {_ref: 'photo'}, alt: 'Tess'},
    slug: {current: 'tess'},
    userId: 'account-of-tess',
    slackChannel: 'C0',
    saleAnnounceChannel: 'C1',
  },
  {_id: 'photo', url: 'https://images.example.test/tess.png'},
]

it('has what a sales page says about a teacher, and no more', async () => {
  const fetch = sanityClient.fetch as unknown as jest.Mock
  fetch.mockImplementation(async (query, params) =>
    (await evaluate(parse(query, {params}), {dataset, params})).get(),
  )
  const {modules} = await getProduct('bundle')
  expect(modules?.[0]).toMatchObject({title: 'Workshop'})
  expect(modules?.[0].instructors).toEqual([
    {
      _id: 'teacher',
      name: 'Tess Teacher',
      bio: 'Teaches',
      picture: {url: 'https://images.example.test/tess.png', alt: 'Tess'},
      slug: 'tess',
    },
  ])
})
