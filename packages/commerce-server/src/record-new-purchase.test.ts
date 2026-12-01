import {NEW_INDIVIDUAL_PURCHASE} from '@skillrecordings/types'
import {recordNewPurchase} from './record-new-purchase'

const mockFindOrCreateUser = jest.fn()
const mockFindOrCreateMerchantCustomer = jest.fn()
const mockCreateMerchantChargeAndPurchase = jest.fn()

jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({
    findOrCreateUser: mockFindOrCreateUser,
    findOrCreateMerchantCustomer: mockFindOrCreateMerchantCustomer,
    createMerchantChargeAndPurchase: mockCreateMerchantChargeAndPurchase,
    getMerchantProduct: jest.fn(),
  }),
}))

test('refuses checkout fulfilment before any write when user resolution is ambiguous', async () => {
  const refusal = new Error('Email identity is ambiguous')
  refusal.name = 'FoldedEmailCollisionError'
  mockFindOrCreateUser.mockRejectedValueOnce(refusal)

  await expect(
    recordNewPurchase('checkout-1', {
      paymentProvider: {
        name: 'paypal',
        paymentClient: 'paypal-client',
        getPurchaseInfo: async () => ({
          customerIdentifier: 'customer-1',
          email: 'buyer@example.test',
          name: null,
          productIdentifier: 'product-1',
          product: {name: null},
          chargeIdentifier: 'charge-1',
          quantity: 1,
          chargeAmount: 10,
          purchaseType: NEW_INDIVIDUAL_PURCHASE,
        }),
      },
    }),
  ).rejects.toBe(refusal)

  expect(mockFindOrCreateMerchantCustomer).not.toHaveBeenCalled()
  expect(mockCreateMerchantChargeAndPurchase).not.toHaveBeenCalled()
})
