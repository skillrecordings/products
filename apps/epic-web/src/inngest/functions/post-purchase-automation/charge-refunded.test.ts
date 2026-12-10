/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {syncDiscordRoles} from 'inngest/functions/discord/sync-discord-roles'
import {chargeRefunded} from './charge-refunded'
import {megaBundleProductId} from './mega-bundle'

jest.mock(
  'inngest/inngest.server',
  () => ({
    inngest: {
      createFunction: (_config: unknown, _trigger: unknown, handler: unknown) =>
        handler,
    },
  }),
  {virtual: true},
)
jest.mock(
  'inngest/functions/discord/sync-discord-roles',
  () => ({syncDiscordRoles: {id: 'fixture-sync-roles'}}),
  {virtual: true},
)
jest.mock('./mega-bundle', () => ({megaBundleProductId: 'fixture-bundle'}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {
    merchantCharge: {findUnique: jest.fn()},
    purchase: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}))

const runStep = async <A>(name: string, work: () => Promise<A>) => work()
// The mock returns the Inngest handler directly.
const run = chargeRefunded as unknown as (input: {
  event: {data: {chargeId: string}}
  step: {
    run: typeof runStep
    invoke: (name: string, options: unknown) => Promise<unknown>
  }
}) => Promise<unknown>

test.each([
  {status: 'Refunded', remainingChildren: 2},
  {status: 'Refunded', remainingChildren: 0},
  {status: 'Disputed', remainingChildren: 2},
])(
  'legacy refund checks the current parent ($status, $remainingChildren active children)',
  async ({status, remainingChildren}) => {
    jest.clearAllMocks()
    jest
      .mocked(prisma.merchantCharge.findUnique)
      .mockResolvedValue({id: 'local-charge'} as Awaited<
        ReturnType<typeof prisma.merchantCharge.findUnique>
      >)
    jest.mocked(prisma.purchase.findFirst).mockResolvedValue({
      id: 'bundle-purchase',
      productId: megaBundleProductId,
    } as Awaited<ReturnType<typeof prisma.purchase.findFirst>>)
    jest
      .mocked(prisma.purchase.findUnique)
      .mockResolvedValue({status, userId: 'buyer'} as Awaited<
        ReturnType<typeof prisma.purchase.findUnique>
      >)
    jest
      .mocked(prisma.purchase.updateMany)
      .mockResolvedValue({count: remainingChildren})
    const invoke = jest.fn(async () => {
      expect(prisma.purchase.updateMany).toHaveBeenCalledTimes(1)
    })

    await run({
      event: {data: {chargeId: 'ch_fixture'}},
      step: {run: runStep, invoke},
    })

    if (status === 'Refunded') {
      expect(prisma.purchase.updateMany).toHaveBeenCalledWith({
        where: {
          id: {startsWith: 'bundle-purchase~'},
          status: {in: ['Valid', 'Restricted']},
        },
        data: {status: 'Refunded'},
      })
    } else {
      expect(prisma.purchase.updateMany).not.toHaveBeenCalled()
    }
    if (status === 'Refunded' && remainingChildren) {
      expect(invoke).toHaveBeenCalledWith(
        'sync Discord after legacy bundle refund',
        {
          function: syncDiscordRoles,
          data: {stripeChargeId: 'ch_fixture', status: 'Refunded'},
          user: {id: 'buyer'},
        },
      )
    } else {
      expect(invoke).not.toHaveBeenCalled()
    }
  },
)
