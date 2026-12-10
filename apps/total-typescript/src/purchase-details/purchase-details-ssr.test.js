/** @jest-environment node */
import {getSdk} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import {getServerSideProps} from '../pages/purchases/[purchaseId]'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}), {
  virtual: true,
})
jest.mock(
  '@skillrecordings/commerce-server',
  () => ({
    convertToSerializeForNextResponse: (value) => value,
  }),
  {virtual: true},
)
jest.mock('@/purchase-details/purchase-details-template', () => () => null)
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/products.server',
  () => ({
    getActiveProducts: async () => ({products: []}),
  }),
)

const ownerId = 'test-owner'
const purchaseId = 'test-bulk-purchase'
const product = {id: 'test-product', name: 'Test Course'}
const bulkCoupon = {id: 'test-coupon', maxUses: 5, usedCount: 1}
const getPurchase = jest.fn()
const getProduct = jest.fn()
const getUserById = jest.fn()
const getPurchaseDetails = jest.fn()

beforeEach(() => {
  jest.resetAllMocks()
  getSdk.mockReturnValue({
    getPurchase,
    getProduct,
    getUserById,
    getPurchaseDetails,
  })
})

function request(userId) {
  getToken.mockResolvedValue({sub: userId})
  const res = {setHeader: jest.fn()}
  return {
    res,
    result: getServerSideProps({req: {}, res, query: {purchaseId}}),
  }
}

it('redirects without purchase data when the signed-in buyer does not own the purchase', async () => {
  getPurchase.mockResolvedValue(null)
  const {res, result} = request('test-other-user')

  await expect(result).resolves.toEqual({
    redirect: {destination: '/purchases', permanent: false},
  })
  expect(getPurchase).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {id: purchaseId, userId: 'test-other-user'},
    }),
  )
  expect(getUserById).not.toHaveBeenCalled()
  expect(getPurchaseDetails).not.toHaveBeenCalled()
  expect(res.setHeader).toHaveBeenCalledWith(
    'Cache-Control',
    'private, no-store',
  )
})

it('lets the team owner view their own bulk purchase and does not cache the response', async () => {
  getPurchase.mockResolvedValue({
    id: purchaseId,
    userId: ownerId,
    productId: product.id,
    bulkCoupon,
  })
  getProduct.mockResolvedValue(product)
  getUserById.mockResolvedValue({email: 'owner@example.test'})
  getPurchaseDetails.mockResolvedValue({existingPurchase: null})
  const {res, result} = request(ownerId)

  await expect(result).resolves.toMatchObject({
    props: {purchase: {id: purchaseId, bulkCoupon}},
  })
  expect(getPurchase).toHaveBeenCalledWith(
    expect.objectContaining({where: {id: purchaseId, userId: ownerId}}),
  )
  expect(res.setHeader).toHaveBeenCalledWith(
    'Cache-Control',
    'private, no-store',
  )
})
