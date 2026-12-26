/** @jest-environment node */
import {getToken} from 'next-auth/jwt'
import {propsForCommerce} from '@skillrecordings/commerce-server'
import {getNotForSale} from 'lib/not-for-sale'
import {getServerSideProps} from '../pages/products/[slug]'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('lib/not-for-sale', () => ({getNotForSale: jest.fn()}))
jest.mock('@skillrecordings/commerce-server', () => ({
  propsForCommerce: jest.fn(),
  convertToSerializeForNextResponse: (value) => value,
}))
jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({getPurchaseDetails: async () => ({purchase: {}})}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/products.server',
  () => ({getProductBySlug: async () => ({productId: 'product'})}),
)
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

test.each([
  ['a visitor', null, []],
  ['someone signed in', {sub: 'user'}, []],
  ['an owner', {sub: 'user'}, [{id: 'purchase', productId: 'product'}]],
])('%s hears whether it can be bought', async (_, token, purchases) => {
  const notForSale = {partOf: null}
  getToken.mockResolvedValue(token)
  getNotForSale.mockResolvedValue(notForSale)
  propsForCommerce.mockResolvedValue({props: {purchases}})
  await expect(
    getServerSideProps({req: {}, query: {}, params: {slug: 'product'}}),
  ).resolves.toMatchObject({props: {notForSale}})
  expect(getNotForSale).toHaveBeenCalledWith('product')
})
