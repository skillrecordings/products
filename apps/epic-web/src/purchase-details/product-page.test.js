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
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({}))
jest.mock('lib/workshops', () => ({getWorkshop: async () => null}))
jest.mock('lib/available-bonuses', () => ({
  getAvailableBonuses: async () => [],
}))
jest.mock('templates/product-template', () => ({}))
jest.mock('templates/purchased-product-template', () => ({}))

const product = {productId: 'course', slug: 'course'}
const open = () =>
  getServerSideProps({req: {}, query: {}, params: {slug: 'course'}})

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}))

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
