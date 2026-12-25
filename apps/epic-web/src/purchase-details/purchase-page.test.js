/** @jest-environment node */
import {getToken} from 'next-auth/jwt'
import {getProduct} from 'lib/products'
import {getServerSideProps} from '../pages/purchase'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('lib/products', () => ({getProduct: jest.fn()}))
jest.mock('components/app/layout', () => () => null)
jest.mock('components/spinner', () => () => null)
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({}),
)
jest.mock('@skillrecordings/skill-lesson/path-to-purchase/pricing', () => ({}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/use-coupon',
  () => ({}),
)
jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => ({}))

beforeEach(() => jest.resetAllMocks())

test.each([
  ['home', null, {}, '/'],
  ['home, with an empty product', null, {productId: ''}, '/'],
  ['to their purchases', {sub: 'user'}, {}, '/purchases'],
])('sends people without a product %s', async (_, token, query, to) => {
  getToken.mockResolvedValue(token)
  await expect(getServerSideProps({req: {}, query})).resolves.toEqual({
    redirect: {destination: to, permanent: false},
  })
  expect(getProduct).not.toHaveBeenCalled()
})

test('shows the product people chose', async () => {
  getProduct.mockResolvedValue({productId: 'product'})
  await expect(
    getServerSideProps({req: {}, query: {productId: 'product'}}),
  ).resolves.toEqual({props: {product: {productId: 'product'}}})
  expect(getProduct).toHaveBeenCalledWith('product')
})

test('still fails when the product cannot be read', async () => {
  getProduct.mockRejectedValue(new Error('no answer'))
  await expect(
    getServerSideProps({req: {}, query: {productId: 'product'}}),
  ).rejects.toThrow('no answer')
})
