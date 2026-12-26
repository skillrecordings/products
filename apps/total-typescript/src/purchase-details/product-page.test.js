/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getServerSideProps} from '../pages/products/[slug]'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('@skillrecordings/database', () => ({getSdk: () => ({})}))
jest.mock('@skillrecordings/commerce-server', () => ({
  propsForCommerce: async () => ({props: {}}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({}),
)
jest.mock('@/lib/workshops', () => ({getWorkshop: async () => null}))
jest.mock('@/templates/product-template', () => ({}))
jest.mock('@/templates/purchased-product-template', () => ({}))

const product = {
  _id: 'id',
  _type: 'product',
  _updatedAt: '',
  _createdAt: '',
  title: 'Course',
  description: null,
  slug: 'course',
  productId: 'course',
  type: 'self-paced',
  state: 'active',
  welcomeVideo: null,
  features: [],
}
const open = () =>
  getServerSideProps({req: {}, query: {}, params: {slug: 'course'}})

beforeEach(() => sanityClient.fetch.mockReset())

test('opens a product with one request', async () => {
  sanityClient.fetch.mockResolvedValue(product)
  await expect(open()).resolves.toMatchObject({props: {product}})
  expect(sanityClient.fetch).toHaveBeenCalledTimes(1)
})

test("opens a product Sanity's cache keeps saying it does not have", async () => {
  sanityClient.fetch.mockImplementation(async (_query, _params, options) =>
    options?.useCdn === false ? product : null,
  )
  await expect(open()).resolves.toMatchObject({props: {product}})
})

test('a product nobody has is not found', async () => {
  sanityClient.fetch.mockResolvedValue(null)
  await expect(open()).resolves.toEqual({notFound: true})
})

test('a product that cannot be read or used is an error, not missing', async () => {
  sanityClient.fetch.mockResolvedValueOnce(null)
  sanityClient.fetch.mockRejectedValueOnce(new Error('no answer'))
  await expect(open()).rejects.toThrow('no answer')
  sanityClient.fetch.mockResolvedValue({...product, title: null})
  await expect(open()).rejects.toThrow()
})
