/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {convertkitTagPurchase} from '@skillrecordings/skill-api/dist/core/services/convertkit'
import {syncConvertkitPurchases} from './sync-convertkit-purchases'

jest.mock('@skillrecordings/database', () => ({
  prisma: {purchase: {findMany: jest.fn()}},
}))
jest.mock('@skillrecordings/skill-api/dist/core/services/convertkit', () => ({
  convertkitTagPurchase: jest.fn(),
}))
jest.mock('@/inngest/inngest.server', () => ({
  inngest: {
    createFunction: (_config: unknown, _trigger: unknown, run: unknown) => run,
    send: jest.fn(),
  },
}))

const purchases = ['one', 'two', 'three'].map((id) => ({
  id,
  user: {email: `${id}@example.test`},
}))
const tag = jest.mocked(convertkitTagPurchase)
const run = () =>
  (syncConvertkitPurchases as any)({
    event: {data: {offset: 0}},
    step: {
      run: (_name: string, work: () => unknown) => work(),
      sleep: async () => {},
    },
  })

let warn: jest.SpyInstance
beforeEach(() => {
  tag.mockReset().mockResolvedValue({tagged: true})
  jest.mocked(prisma.purchase.findMany).mockResolvedValue(purchases as any)
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
})

it('asks Kit who has the tag before adding it', async () => {
  await run()
  expect(tag.mock.calls).toEqual(
    purchases.map((purchase) => [purchase.user.email, purchase, {retry: true}]),
  )
  expect(warn).not.toHaveBeenCalled()
})

it('logs the id of a buyer Kit refuses, and carries on', async () => {
  const refused = {tagged: true, reason: 'Kit refused the purchase date'}
  tag.mockResolvedValueOnce(refused)
  await run()
  expect(tag).toHaveBeenCalledTimes(3)
  expect(warn.mock.calls).toEqual([
    ['Kit purchase tag', {purchaseId: 'one', ...refused}],
  ])
})

it('stops when Kit is down', async () => {
  tag.mockResolvedValueOnce({tagged: true})
  tag.mockRejectedValueOnce(new Error('Kit is down'))
  await expect(run()).rejects.toThrow('Kit is down')
  expect(tag).toHaveBeenCalledTimes(2)
})
