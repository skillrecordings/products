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
    purchase: {findMany: jest.fn()},
    user: {findMany: jest.fn()},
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

function buyer(id: string, status: string, independent = false) {
  return {
    id,
    name: null,
    email: `${id}@example.test`,
    emailVerified: null,
    image: null,
    roles: 'User',
    fields: null,
    purchases: [
      {productId: childProductId, status},
      ...(independent ? [{productId: childProductId, status: 'Valid'}] : []),
    ],
  }
}

function mockDiscordAccounts(ids = ['buyer']) {
  for (const id of ids) {
    jest.mocked(prisma.account.findFirst).mockResolvedValueOnce({
      providerAccountId: `discord-${id}`,
    } as Awaited<ReturnType<typeof prisma.account.findFirst>>)
  }
  jest.mocked(getDiscordUser).mockResolvedValue({
    user: {},
    roles: ['unrelated-role', paidRole],
  } as Awaited<ReturnType<typeof getDiscordUser>>)
}

function statusEvent(status: string) {
  return {
    name: PURCHASE_STATUS_UPDATED_EVENT,
    data: {stripeChargeId: 'ch_fixture', status},
  }
}

test.each([
  ['Refunded', false],
  ['Disputed', false],
  ['Refunded', true],
  ['Disputed', true],
])(
  'reconciles a %s Mega Bundle charge (separate valid purchase: %s)',
  async (status, independent) => {
    jest
      .mocked(prisma.purchase.findMany)
      .mockResolvedValue([{userId: 'buyer'}] as Awaited<
        ReturnType<typeof prisma.purchase.findMany>
      >)
    jest
      .mocked(prisma.user.findMany)
      .mockResolvedValue([buyer('buyer', status, independent)])
    mockDiscordAccounts()

    await run({event: statusEvent(status), step: {run: runStep}})

    expect(prisma.purchase.findMany).toHaveBeenCalledWith({
      where: {merchantCharge: {identifier: 'ch_fixture'}},
      select: {userId: true},
    })
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({where: {id: {in: ['buyer']}}}),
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

test('reconciles each distinct owner on a shared charge exactly once', async () => {
  const buyers = ['first-buyer', 'second-buyer']
  jest
    .mocked(prisma.purchase.findMany)
    .mockResolvedValue([
      {userId: buyers[0]},
      {userId: buyers[1]},
      {userId: buyers[0]},
      {userId: null},
    ] as Awaited<ReturnType<typeof prisma.purchase.findMany>>)
  jest
    .mocked(prisma.user.findMany)
    .mockResolvedValue(buyers.map((id) => buyer(id, 'Disputed')))
  mockDiscordAccounts(buyers)
  const names = new Set<string>()

  await run({
    event: statusEvent('Disputed'),
    step: {
      run: async (name, work) => {
        expect(names.has(name)).toBe(false)
        names.add(name)
        return work()
      },
    },
  })

  expect(prisma.user.findMany).toHaveBeenCalledWith(
    expect.objectContaining({where: {id: {in: buyers}}}),
  )
  expect(fetchAsDiscordBot).toHaveBeenCalledTimes(2)
  for (const id of buyers) {
    expect(fetchAsDiscordBot).toHaveBeenCalledWith(
      expect.stringContaining(`/members/discord-${id}`),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({roles: ['unrelated-role']}),
      }),
    )
  }
})
