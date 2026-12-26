/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {sanityClient} from 'utils/sanity-client'
import {getNotForSale} from './not-for-sale'

jest.mock('@skillrecordings/database', () => ({
  prisma: {product: {findFirst: jest.fn()}},
}))
jest.mock('utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))

const findProduct = prisma.product.findFirst as unknown as jest.Mock
const readContent = sanityClient.fetch as unknown as jest.Mock
const log = jest.spyOn(console, 'error').mockImplementation(() => {})

const bundle = {
  title: 'Bundle',
  slug: 'bundle',
  productId: 'bundle',
  modules: ['one', 'two'],
}
const selling = (...ids: string[]) =>
  findProduct.mockImplementation(async ({where}) =>
    // Prisma drops an undefined id, and then any product matches.
    where.id === undefined || ids.includes(where.id) ? {id: 'any'} : null,
  )

beforeEach(() => jest.clearAllMocks())

test('a product with a price can be bought', async () => {
  selling('product')
  await expect(getNotForSale('product')).resolves.toBeNull()
  expect(readContent).not.toHaveBeenCalled()
  // the price box needs the first, checkout the second
  expect(findProduct.mock.calls[0][0].where).toEqual({
    id: 'product',
    prices: {some: {status: 1}},
    merchantProducts: {some: {status: 1, merchantPrices: {some: {status: 1}}}},
  })
})

test.each([
  ['a bundle that has it', [bundle], bundle.slug],
  ['the first that has it', [{...bundle, modules: ['two']}, bundle], 'bundle'],
  ['a bundle without it', [{...bundle, modules: ['two']}], undefined],
  ['a bundle with nothing in it', [{...bundle, modules: null}], undefined],
  ['a bundle nobody can buy', [{...bundle, productId: 'old'}], undefined],
  ['a bundle without an id', [{...bundle, productId: undefined}], undefined],
  ['no bundle', null, undefined],
])('without a price, it names %s', async (_, bundles, slug) => {
  selling('bundle')
  readContent.mockResolvedValue({modules: ['one'], bundles})
  const notForSale = await getNotForSale('product')
  expect(notForSale).toEqual({partOf: slug ? {title: 'Bundle', slug} : null})
})

test.each([[null], [{modules: null, bundles: [bundle]}]])(
  'a product with nothing in it is part of nothing',
  async (product) => {
    selling('bundle')
    readContent.mockResolvedValue(product)
    await expect(getNotForSale('product')).resolves.toEqual({partOf: null})
  },
)

test('needs everything in the bundle, not just some of it', async () => {
  selling('bundle')
  readContent.mockResolvedValue({modules: ['one', 'three'], bundles: [bundle]})
  await expect(getNotForSale('product')).resolves.toEqual({partOf: null})
})

test('keeps selling when the price cannot be checked', async () => {
  findProduct.mockRejectedValue(new Error('private'))
  await expect(getNotForSale('product')).resolves.toBeNull()
  expect(log.mock.calls).toEqual([['product_for_sale_check_failed']])
})

test('still says so when the bundle cannot be read', async () => {
  selling('bundle')
  readContent.mockRejectedValue(new Error('private'))
  await expect(getNotForSale('product')).resolves.toEqual({partOf: null})
  expect(log.mock.calls).toEqual([['product_bundle_check_failed']])
})

test.each([undefined, null, ''])('asks nothing without an id', async (id) => {
  await expect(getNotForSale(id)).resolves.toBeNull()
  expect(findProduct).not.toHaveBeenCalled()
})
