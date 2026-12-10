/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {PURCHASE_STATUS_UPDATED_EVENT} from '@skillrecordings/inngest'
import {fetchAsDiscordBot, getDiscordUser} from 'lib/discord-query'
import {syncDiscordRoles} from './sync-discord-roles'

jest.mock(
  'inngest/inngest.server',
  () => ({
    inngest: {
      createFunction: (
        _config: unknown,
        _triggers: unknown,
        handler: unknown,
      ) => handler,
    },
  }),
  {virtual: true},
)
jest.mock('@skillrecordings/database', () => ({
  prisma: {
    purchase: {findFirst: jest.fn()},
    user: {findUnique: jest.fn()},
    account: {findFirst: jest.fn()},
  },
}))
jest.mock(
  'lib/discord-query',
  () => ({
    fetchAsDiscordBot: jest.fn(),
    getDiscordUser: jest.fn(),
    fetchJsonAsDiscordBot: jest.fn(),
  }),
  {virtual: true},
)

const originalRole = process.env.DISCORD_ROLE_EPIC_WEB
const paidRole = 'epic-web-paid-fixture'
const childProductId = '1b6e7ed6-8a15-48f1-8dd7-e76612581ee8'
const runStep = async <A>(name: string, work: () => Promise<A>) => work()
// The mocked Inngest adapter returns the handler rather than a function record.
const run = syncDiscordRoles as unknown as (input: {
  event: {name: string; data: {stripeChargeId: string; status: string}}
  step: {run: typeof runStep}
}) => Promise<unknown>

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DISCORD_ROLE_EPIC_WEB = paidRole
})
afterAll(() => {
  if (originalRole === undefined) delete process.env.DISCORD_ROLE_EPIC_WEB
  else process.env.DISCORD_ROLE_EPIC_WEB = originalRole
})

test.each([
  ['Refunded', false],
  ['Disputed', false],
  ['Refunded', true],
])(
  'reconciles a %s Mega Bundle charge (separate valid purchase: %s)',
  async (status, independent) => {
    jest
      .mocked(prisma.purchase.findFirst)
      .mockResolvedValue({userId: 'buyer'} as Awaited<
        ReturnType<typeof prisma.purchase.findFirst>
      >)
    const buyer = {
      id: 'buyer',
      name: null,
      email: 'buyer@example.test',
      emailVerified: null,
      image: null,
      roles: 'User',
      fields: null,
      purchases: [
        {productId: childProductId, status},
        ...(independent ? [{productId: childProductId, status: 'Valid'}] : []),
      ],
    }
    jest.mocked(prisma.user.findUnique).mockResolvedValue(buyer)
    jest
      .mocked(prisma.account.findFirst)
      .mockResolvedValue({providerAccountId: 'discord-buyer'} as Awaited<
        ReturnType<typeof prisma.account.findFirst>
      >)
    jest.mocked(getDiscordUser).mockResolvedValue({
      user: {},
      roles: ['unrelated-role', paidRole],
    } as Awaited<ReturnType<typeof getDiscordUser>>)

    await run({
      event: {
        name: PURCHASE_STATUS_UPDATED_EVENT,
        data: {stripeChargeId: 'ch_fixture', status},
      },
      step: {run: runStep},
    })

    expect(prisma.purchase.findFirst).toHaveBeenCalledWith({
      where: {merchantCharge: {identifier: 'ch_fixture'}},
      select: {userId: true},
    })
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({where: {id: 'buyer'}}),
    )
    expect(fetchAsDiscordBot).toHaveBeenCalledWith(
      expect.stringContaining('/members/discord-buyer'),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          roles: ['unrelated-role', ...(independent ? [paidRole] : [])],
        }),
      }),
    )
  },
)
