/** @jest-environment node */
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createTRPCProxyClient, httpBatchLink} from '@trpc/client'
import {getServerSession} from 'next-auth'
import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import fetch, {Headers, Request, Response} from 'node-fetch'
import superjson from 'superjson'
import handler from '@/pages/api/trpc/[trpc]'

// Use the real Next route, tRPC procedures, transformer and request context.
// Mount only device approval and stub the external auth and database boundaries.
jest.mock('@skillrecordings/skill-lesson', () => ({
  ...jest.requireActual('@skillrecordings/skill-lesson/trpc/trpc.server'),
  ...jest.requireActual('@skillrecordings/skill-lesson/trpc/trpc-context'),
}))
jest.mock('@/trpc/routers/_app', () => {
  const {router} = jest.requireActual(
    '@skillrecordings/skill-lesson/trpc/trpc.server',
  )
  const {deviceVerificationRouter} = jest.requireActual('./device-verification')
  return {appRouter: router({deviceVerification: deviceVerificationRouter})}
})
jest.mock('@/pages/api/auth/[...nextauth]', () => ({nextAuthOptions: {}}))
jest.mock('next-auth', () => ({
  getServerSession: jest.fn().mockResolvedValue(null),
}))
jest.mock('next-auth/jwt', () => ({
  getToken: jest.fn().mockResolvedValue(null),
}))
jest.mock('@skillrecordings/database', () => ({
  PrismaClient: jest.fn(),
  prisma: {deviceVerification: {findFirst: jest.fn(), update: jest.fn()}},
}))

it('refuses a cross-site approval POST through the Next HTTP and tRPC boundary', async () => {
  // Jest 27's Node environment does not expose the Fetch API globals.
  Object.assign(global, {Headers, Request, Response})
  const {apiResolver} = require('next/dist/server/api-utils/node/api-resolver')
  const mount = '/api/trpc/'
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const query = {
      ...Object.fromEntries(url.searchParams),
      trpc: url.pathname.slice(mount.length),
    }
    void apiResolver(req, res, query, handler, {}, false)
  })
  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  const site = `http://127.0.0.1:${server.address().port}`
  const client = (headers) =>
    createTRPCProxyClient({
      transformer: superjson,
      links: [
        httpBatchLink({
          url: `${site}${mount.slice(0, -1)}`,
          fetch: (url, options) =>
            fetch(url, {...options, agent: false, timeout: 2500}),
          headers,
        }),
      ],
    })

  try {
    const outside = client({
      origin: 'https://outside.example',
      'sec-fetch-site': 'cross-site',
    })
    await expect(
      outside.deviceVerification.verify.mutate({userCode: 'unused-fixture'}),
    ).rejects.toMatchObject({
      data: {code: 'FORBIDDEN', httpStatus: 403},
      meta: {response: {status: 403}},
    })
    expect(getServerSession).toHaveBeenCalledTimes(1)
    expect(getToken).not.toHaveBeenCalled()
    expect(prisma.deviceVerification.findFirst).not.toHaveBeenCalled()
    expect(prisma.deviceVerification.update).not.toHaveBeenCalled()

    const inside = client({origin: site, 'sec-fetch-site': 'same-origin'})
    await expect(
      inside.deviceVerification.verify.mutate({userCode: 'unused-fixture'}),
    ).resolves.toEqual({status: 'login-required'})
    expect(getToken).toHaveBeenCalledTimes(1)
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
