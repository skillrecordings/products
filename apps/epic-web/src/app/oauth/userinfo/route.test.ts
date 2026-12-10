/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {headers} from 'next/headers'
import * as discordHelpers from '../../../lib/discord-query'
import {getUser} from './get-user'
import {GET} from './route'

jest.mock('server-only', () => ({}), {virtual: true})
jest.mock('@skillrecordings/database', () => ({
  prisma: {deviceAccessToken: {findFirst: jest.fn()}},
}))
jest.mock('next/headers', () => ({headers: jest.fn()}))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: {status: number}) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))
jest.mock('./get-user', () => ({getUser: jest.fn()}))

const request = {} as Request
const readToken = jest.mocked(prisma.deviceAccessToken.findFirst)
const discordLookup = jest.spyOn(discordHelpers, 'getDiscordUser')

beforeEach(() => jest.resetAllMocks())

test('Discord server helpers do not expose account reads or unlink operations', () => {
  expect(Object.keys(discordHelpers).sort()).toEqual([
    'fetchAsDiscordBot',
    'fetchJsonAsDiscordBot',
    'getDiscordUser',
  ])
})

test.each([undefined, 'invalid-device-credential'])(
  'userinfo refuses missing or unrecognized device authorization (%s)',
  async (credential) => {
    // This route only reads Headers.get; no browser/network object is needed.
    jest.mocked(headers).mockResolvedValue({
      get: () => (credential ? `Bearer ${credential}` : null),
    } as unknown as Awaited<ReturnType<typeof headers>>)
    readToken.mockResolvedValue(null)

    await expect(GET(request)).resolves.toMatchObject({
      status: credential ? 404 : 403,
    })
    expect(getUser).not.toHaveBeenCalled()
    expect(discordLookup).not.toHaveBeenCalled()
  },
)

test('userinfo looks up Discord only for the user bound to the device token', async () => {
  jest.mocked(headers).mockResolvedValue({
    get: () => 'Bearer fixture-device',
  } as unknown as Awaited<ReturnType<typeof headers>>)
  readToken.mockResolvedValue({userId: 'authenticated-user'} as Awaited<
    ReturnType<typeof readToken>
  >)
  jest.mocked(getUser).mockResolvedValue({
    accounts: [{provider: 'discord', providerAccountId: 'own-discord-account'}],
  } as Awaited<ReturnType<typeof getUser>>)
  discordLookup.mockResolvedValue(null)

  await expect(
    GET({
      url: 'https://example.test/oauth/userinfo?userId=unrelated-user',
    } as Request),
  ).resolves.toMatchObject({status: 200})
  expect(getUser).toHaveBeenCalledWith('authenticated-user')
  expect(discordLookup).toHaveBeenCalledWith('own-discord-account')
})
