/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {findProduct, getProduct} from './products'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const fetch = sanityClient.fetch as unknown as jest.Mock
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

beforeEach(() => fetch.mockReset())

test('finds a product with one request', async () => {
  fetch.mockResolvedValue(product)
  await expect(findProduct('course')).resolves.toMatchObject(product)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('asks again before it calls a product unknown', async () => {
  fetch.mockResolvedValueOnce(null).mockResolvedValueOnce(product)
  await expect(findProduct('course')).resolves.toMatchObject(product)
  fetch.mockResolvedValue(null)
  await expect(findProduct('unknown')).resolves.toBeNull()
})

test("finds a product Sanity's cache keeps saying it does not have", async () => {
  fetch.mockImplementation(async (_query, _params, options) =>
    options?.useCdn === false ? product : null,
  )
  await expect(findProduct('course')).resolves.toMatchObject(product)
})

test('fails when a product cannot be read or used', async () => {
  fetch.mockRejectedValueOnce(new Error('no answer'))
  await expect(findProduct('course')).rejects.toThrow('no answer')
  fetch.mockResolvedValue({...product, title: null})
  await expect(findProduct('course')).rejects.toThrow()
})

test('getProduct still fails for an unknown product', async () => {
  fetch.mockResolvedValue(null)
  await expect(getProduct('unknown')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
