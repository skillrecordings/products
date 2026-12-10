/** @jest-environment node */
import {
  NEW_PURCHASE_CREATED_EVENT,
  PURCHASE_STATUS_UPDATED_EVENT,
} from '@skillrecordings/inngest'
import {prisma} from '@skillrecordings/database'
import {discordAccountLinked} from './discord-account-linked'
import {syncDiscordRoles} from './sync-discord-roles'

jest.mock('server-only', () => ({}), {virtual: true})
// The event package initializes a client at import time; the fixture registers
// the workers on its own no-I/O adapter below.
jest.mock('inngest', () => ({
  Inngest: jest.fn(() => ({createFunction: () => undefined})),
}))
jest.mock(
  '@/inngest/inngest.server',
  () => ({
    inngest: {
      // Run registered handlers without a live Inngest service.
      createFunction: (_config, _triggers, handler) => handler,
    },
  }),
  {virtual: true},
)
jest.mock('@skillrecordings/database', () => ({
  prisma: {
    user: {findFirst: jest.fn(), findMany: jest.fn()},
    purchase: {findMany: jest.fn()},
    account: {findFirst: jest.fn()},
  },
}))

test('purchase and account-link workers sync paid roles through the real Discord helper', async () => {
  const previousEnv = process.env
  const previousFetch = global.fetch
  process.env = {
    ...previousEnv,
    DISCORD_GUILD_ID: 'fixture-guild',
    DISCORD_BOT_TOKEN: 'fixture-bot',
    DISCORD_ROLE_ER_V2: 'paid-role',
  }

  const user = {
    id: 'fixture-user',
    purchases: [
      {productId: 'kcd_product-clzlrf0g5000008jm0czdanmz', status: 'Valid'},
    ],
  }
  const discordId = 'fixture-member'
  const discordAccount = {provider: 'discord', providerAccountId: discordId}
  const member = {user: {id: discordId}, roles: ['community-role']}
  const api = 'https://discord.com/api'
  const memberUrl = `${api}/guilds/fixture-guild/members/${discordId}`
  const fetch = jest.fn(async (url, options) => {
    if (url === `${api}/users/@me`) return {json: async () => member.user}
    if (
      url === memberUrl &&
      [undefined, 'PUT', 'PATCH'].includes(options?.method)
    ) {
      return {ok: true, json: async () => member}
    }
    throw new Error('Unexpected fixture request')
  })
  global.fetch = fetch

  try {
    prisma.user.findMany.mockResolvedValue([user])
    prisma.purchase.findMany.mockResolvedValue([
      {userId: user.id},
      {userId: user.id},
      {userId: null},
    ])
    const userQuery = {
      where: {id: {in: [user.id]}},
      select: {id: true, purchases: {select: {productId: true, status: true}}},
    }
    const accountQuery = {where: {userId: user.id, provider: 'discord'}}
    prisma.user.findFirst.mockResolvedValue(user)
    prisma.account.findFirst.mockResolvedValue(discordAccount)
    const step = {
      run: async (_name, run) => run(),
      sleep: async () => {},
      invoke: jest.fn(async (_name, {function: worker, user: eventUser}) =>
        worker({event: {user: eventUser}, step}),
      ),
    }
    const assertRolePatch = () =>
      expect(fetch).toHaveBeenCalledWith(
        memberUrl,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({roles: ['community-role', 'paid-role']}),
          headers: expect.objectContaining({Authorization: 'Bot fixture-bot'}),
        }),
      )

    await syncDiscordRoles({
      event: {name: NEW_PURCHASE_CREATED_EVENT, user: {id: user.id}},
      step,
    })
    assertRolePatch()
    expect(prisma.purchase.findMany).not.toHaveBeenCalled()
    expect(prisma.user.findMany).toHaveBeenNthCalledWith(1, userQuery)
    expect(prisma.account.findFirst).toHaveBeenNthCalledWith(1, accountQuery)
    fetch.mockClear()

    await syncDiscordRoles({
      event: {
        name: PURCHASE_STATUS_UPDATED_EVENT,
        user: {id: 'not-the-charge-owner'},
        data: {stripeChargeId: 'fixture-charge'},
      },
      step,
    })
    expect(prisma.purchase.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.purchase.findMany).toHaveBeenCalledWith({
      where: {merchantCharge: {identifier: 'fixture-charge'}},
      select: {userId: true},
    })
    expect(prisma.user.findMany).toHaveBeenNthCalledWith(2, userQuery)
    expect(prisma.account.findFirst).toHaveBeenNthCalledWith(2, accountQuery)
    assertRolePatch()
    fetch.mockClear()

    await discordAccountLinked({
      event: {
        user: {id: user.id},
        data: {
          account: {...discordAccount, access_token: 'fixture-oauth'},
          profile: member.user,
        },
      },
      step,
    })
    expect(fetch).toHaveBeenCalledWith(
      memberUrl,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({access_token: 'fixture-oauth'}),
      }),
    )
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: {id: user.id},
      include: {accounts: true, purchases: true},
    })
    expect(prisma.account.findFirst).toHaveBeenNthCalledWith(3, accountQuery)
    expect(prisma.user.findMany).toHaveBeenNthCalledWith(3, userQuery)
    expect(prisma.account.findFirst).toHaveBeenNthCalledWith(4, accountQuery)
    expect(step.invoke).toHaveBeenCalledWith(
      'sync-discord-roles',
      expect.objectContaining({function: syncDiscordRoles}),
    )
    assertRolePatch()
  } finally {
    process.env = previousEnv
    global.fetch = previousFetch
  }
})
