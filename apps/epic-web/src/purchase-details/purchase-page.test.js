/** @jest-environment node */
import {getToken} from 'next-auth/jwt'
import {findProduct} from 'lib/products'
import {getServerSideProps} from '../pages/purchase'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('lib/products', () => ({findProduct: jest.fn()}))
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
  ['home, with two products', null, {productId: ['a', 'a']}, '/'],
])('sends people without a product %s', async (_, token, query, to) => {
  getToken.mockResolvedValue(token)
  await expect(getServerSideProps({req: {}, query})).resolves.toEqual({
    redirect: {destination: to, permanent: false},
  })
  expect(findProduct).not.toHaveBeenCalled()
})

test('shows the product people chose', async () => {
  const product = {productId: 'product', upgradableTo: [{productId: 'bundle'}]}
  findProduct.mockResolvedValue(product)
  await expect(
    getServerSideProps({req: {}, query: {productId: 'product'}}),
  ).resolves.toEqual({props: {product}})
  expect(findProduct).toHaveBeenCalledWith('product')
})

test.each([undefined, null, [], [null]])(
  'sends people on when the product has no upgrade (%j)',
  async (upgradableTo) => {
    findProduct.mockResolvedValue({productId: 'product', upgradableTo})
    const request = {req: {}, query: {productId: 'product'}}
    await expect(getServerSideProps(request)).resolves.toEqual({
      redirect: {destination: '/', permanent: false},
    })
    getToken.mockResolvedValue({sub: 'user'})
    await expect(getServerSideProps(request)).resolves.toEqual({
      redirect: {destination: '/purchases', permanent: false},
    })
  },
)

test.each([
  ['home', null, '/'],
  ['to their purchases', {sub: 'user'}, '/purchases'],
])('sends people with an unknown product %s', async (_, token, to) => {
  getToken.mockResolvedValue(token)
  findProduct.mockResolvedValue(null)
  await expect(
    getServerSideProps({req: {}, query: {productId: 'unknown'}}),
  ).resolves.toEqual({redirect: {destination: to, permanent: false}})
})

test('still fails when the product cannot be read', async () => {
  findProduct.mockRejectedValue(new Error('no answer'))
  await expect(
    getServerSideProps({req: {}, query: {productId: 'product'}}),
  ).rejects.toThrow('no answer')
})
