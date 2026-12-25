import {prisma} from '@skillrecordings/database'
import {PURCHASE_TAGGING_FAILED_EVENT} from '@skillrecordings/inngest'
import {convertkitTagPurchase} from './convertkit-tag-purchase'
import {retryPurchaseTagging} from './retry-purchase-tagging'

jest.mock('@skillrecordings/database', () => ({
  prisma: {purchase: {findUnique: jest.fn()}},
}))
jest.mock('./convertkit-tag-purchase', () => ({
  convertkitTagPurchase: jest.fn(),
}))

const createFunction = jest.fn((_config, _trigger, run) => run)
const run = () =>
  (retryPurchaseTagging({createFunction} as any) as any)({
    event: {data: {purchaseId: 'purchase'}},
    step: {run: (_name: string, work: () => unknown) => work()},
  })
const found = jest.mocked(prisma.purchase.findUnique)

beforeEach(() => jest.clearAllMocks())

it('tags the buyer the webhook could not tag', async () => {
  const purchase = {id: 'purchase', user: {email: 'buyer@example.test'}} as any
  found.mockResolvedValue(purchase)
  jest
    .mocked(convertkitTagPurchase)
    .mockResolvedValue({tagged: true, details: {body: 'private'}} as any)
  await expect(run()).resolves.toEqual({tagged: true})
  expect(convertkitTagPurchase).toHaveBeenCalledWith(
    'buyer@example.test',
    purchase,
  )
  expect(createFunction.mock.calls[0][1]).toEqual({
    event: PURCHASE_TAGGING_FAILED_EVENT,
  })
})

it('fails, so it runs again, while the product cannot be read', async () => {
  found.mockResolvedValue({user: {email: 'buyer@example.test'}} as any)
  jest.mocked(convertkitTagPurchase).mockRejectedValue(new Error('unreadable'))
  await expect(run()).rejects.toThrow('unreadable')
})

it('stops when the purchase is gone', async () => {
  found.mockResolvedValue(null)
  await expect(run()).resolves.toMatchObject({tagged: false})
  expect(convertkitTagPurchase).not.toHaveBeenCalled()
})
