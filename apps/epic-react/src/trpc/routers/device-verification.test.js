/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import {POST as issueReactCode} from '@/app/oauth/device/code/route'
import {POST as redeemReactCode} from '@/app/oauth/token/route'
import {deviceVerificationRouter as reactRouter} from './device-verification'
import {POST as issueWebCode} from '../../../../epic-web/src/app/oauth/device/code/route'
import {POST as redeemWebCode} from '../../../../epic-web/src/app/oauth/token/route'
import {deviceVerificationRouter as webRouter} from '../../../../epic-web/src/trpc/routers/device-verification'

jest.mock('@skillrecordings/skill-lesson', () => {
  const trpc = jest.requireActual('@trpc/server').initTRPC.create()
  return {publicProcedure: trpc.procedure, router: trpc.router}
})
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (data, init) =>
      new (jest.requireActual('node-fetch').Response)(
        JSON.stringify(data),
        init,
      ),
  },
}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {
    deviceVerification: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    deviceAccessToken: {create: jest.fn()},
    user: {findUnique: jest.fn()},
  },
}))

const user = {id: 'synthetic-learner'}
const approvalHeaders = {
  host: 'course.example',
  origin: 'https://course.example',
  'content-type': 'application/json; charset=UTF-8',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-origin',
}

describe.each([
  ['Epic React', reactRouter, issueReactCode, redeemReactCode],
  ['Epic Web', webRouter, issueWebCode, redeemWebCode],
])('%s device approval', (_app, approval, issueCode, redeemCode) => {
  let row
  const verify = (userCode, headers = approvalHeaders, method = 'POST') =>
    approval.createCaller({req: {method, headers}}).verify({userCode})

  beforeEach(() => {
    jest.resetAllMocks()
    row = undefined
    getToken.mockResolvedValue(user)
    prisma.deviceVerification.create.mockImplementation(async ({data}) => {
      row = {...data, deviceCode: 'synthetic-device', verifiedAt: null}
      return row
    })
    prisma.deviceVerification.findFirst.mockImplementation(async ({where}) =>
      row && Object.entries(where).every(([key, value]) => row[key] === value)
        ? row
        : null,
    )
    prisma.deviceVerification.update.mockImplementation(async ({data}) => {
      Object.assign(row, data)
      return row
    })
    prisma.deviceVerification.delete.mockImplementation(async () => {
      row = undefined
    })
    prisma.user.findUnique.mockResolvedValue(user)
    prisma.deviceAccessToken.create.mockResolvedValue({
      token: 'synthetic-token',
    })
  })

  it.each(
    [
      [
        'cross-site text/plain',
        {
          origin: 'https://other.example',
          'content-type': 'text/plain',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'no-cors',
        },
      ],
      [
        'cross-site without Origin',
        {origin: undefined, 'sec-fetch-site': 'cross-site'},
      ],
      ['text/plain even on the same origin', {'content-type': 'text/plain'}],
      [
        'URL-encoded forms',
        {'content-type': 'application/x-www-form-urlencoded'},
      ],
      [
        'multipart forms',
        {'content-type': 'multipart/form-data; boundary=fixture'},
      ],
      ['GET', {}, 'GET'],
      ['PUT', {}, 'PUT'],
      ['OPTIONS', {}, 'OPTIONS'],
      ['scheme mismatch', {origin: 'http://course.example'}],
      ['port mismatch', {origin: 'https://course.example:444'}],
      ['hostname prefix', {origin: 'https://evil-course.example'}],
      ['hostname suffix', {origin: 'https://course.example.evil.test'}],
      [
        'matching Origin with cross-site fetch metadata',
        {'sec-fetch-site': 'cross-site'},
      ],
      ['no-cors mode even with JSON', {'sec-fetch-mode': 'no-cors'}],
      ['no origin proof', {origin: undefined, 'sec-fetch-site': undefined}],
      [
        'mismatched Origin',
        {
          origin: 'https://other.example',
          'sec-fetch-site': undefined,
          'x-forwarded-host': 'other.example',
        },
      ],
    ].map(([name, headers, method = 'POST']) => [name, headers, method]),
  )(
    'refuses %s without reading or writing approval state',
    async (_name, overrides, method) => {
      await expect(
        verify('synthetic-code', {...approvalHeaders, ...overrides}, method),
      ).rejects.toMatchObject({code: 'FORBIDDEN'})
      expect(getToken).not.toHaveBeenCalled()
      expect(prisma.deviceVerification.findFirst).not.toHaveBeenCalled()
      expect(prisma.deviceVerification.update).not.toHaveBeenCalled()
    },
  )

  it('still requires a login on a same-origin request', async () => {
    getToken.mockResolvedValueOnce(null)
    await expect(verify('synthetic-code')).resolves.toEqual({
      status: 'login-required',
    })
    expect(prisma.deviceVerification.update).not.toHaveBeenCalled()
  })

  it.each([
    ['matching Origin', approvalHeaders],
    [
      'same-origin fetch metadata without Origin',
      {...approvalHeaders, origin: undefined},
    ],
  ])(
    'completes issuance, approval and CLI redemption with %s',
    async (_name, headers) => {
      const issued = await (await issueCode()).json()
      const poll = () =>
        redeemCode({
          formData: async () =>
            new URLSearchParams({device_code: issued.device_code}),
        })

      expect(await (await poll()).json()).toMatchObject({
        error: 'authorization_pending',
      })
      await expect(verify(issued.user_code, headers)).resolves.toEqual({
        status: 'device-verified',
      })
      expect(prisma.deviceVerification.update).toHaveBeenCalledWith({
        where: {deviceCode: issued.device_code},
        data: {verifiedAt: expect.any(Date), verifiedByUserId: user.id},
      })
      const redeemed = await poll()
      expect(redeemed.status).toBe(200)
      expect(await redeemed.json()).toMatchObject({
        access_token: 'synthetic-token',
        token_type: 'bearer',
      })
      expect(prisma.deviceAccessToken.create).toHaveBeenCalledWith({
        data: {userId: user.id},
      })
    },
  )
})
