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
  (retryPurchaseTagging({id: 'shop', createFunction} as any) as any)({
    event: {data: {purchaseId: 'purchase'}},
    step: {run: (_name: string, work: () => unknown) => work()},
  })
const found = jest.mocked(prisma.purchase.findUnique)

beforeEach(() => jest.clearAllMocks())

const sold = {
  id: 'purchase',
  status: 'Valid',
  user: {email: 'buyer@example.test'},
}

it.each(['Valid', 'Restricted'])('tags a %s purchase', async (status) => {
  const purchase = {...sold, status} as any
  found.mockResolvedValue(purchase)
  jest.mocked(convertkitTagPurchase).mockResolvedValue({tagged: true})
  await expect(run()).resolves.toEqual({tagged: true})
  expect(convertkitTagPurchase).toHaveBeenCalledWith(
    'buyer@example.test',
    purchase,
    {retry: true},
  )
  expect(createFunction.mock.calls[0][1]).toEqual({
    event: PURCHASE_TAGGING_FAILED_EVENT,
  })
})

it('fails, so it runs again, while the product cannot be read', async () => {
  found.mockResolvedValue(sold as any)
  jest.mocked(convertkitTagPurchase).mockRejectedValue(new Error('unreadable'))
  await expect(run()).rejects.toThrow('unreadable')
})

it('stops when the purchase is gone', async () => {
  found.mockResolvedValue(null)
  await expect(run()).resolves.toMatchObject({tagged: false})
  expect(convertkitTagPurchase).not.toHaveBeenCalled()
})

it.each(['Refunded', 'Disputed', 'Banned', 'Transferred'])(
  'does nothing for a %s purchase',
  async (status) => {
    found.mockResolvedValue({...sold, status} as any)
    await expect(run()).resolves.toEqual({
      tagged: false,
      reason: `purchase is ${status}`,
    })
    expect(convertkitTagPurchase).not.toHaveBeenCalled()
  },
)

it('tries 11 times, then logs which purchase, and nothing else', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  await run()
  const [{retries, onFailure}] = createFunction.mock.calls[0]
  expect(retries).toBe(10)

  const event = {data: {purchaseId: 'purchase'}, user: {email: 'private'}}
  const error = new Error('private')
  await onFailure({event: {data: {event, error}}, error})
  expect(log.mock.calls).toEqual([
    ['kit.purchase_tag.gave_up', {shop: 'shop', purchaseId: 'purchase'}],
  ])
  log.mockRestore()
})
