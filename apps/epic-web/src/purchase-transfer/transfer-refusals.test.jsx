/** @jest-environment ../../packages/scripts/node_modules/jest-environment-jsdom */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server.node'
import {createRoot} from 'react-dom/client'
import {act} from 'react-dom/test-utils'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {httpBatchLink} from '@trpc/client'
import {createTRPCReact} from '@trpc/react-query'
import {transferRefusal} from '@skillrecordings/skill-lesson/lib/transfer-acceptance'
import AcceptPage, {
  getServerSideProps,
} from '../pages/transfer/[purchaseUserTransferId]'
import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import {trpc} from '../trpc/trpc.client'
import {Transfer} from './purchase-transfer'

jest.mock(
  'components/app/layout',
  () => ({__esModule: true, default: ({children}) => children}),
  {virtual: true},
)
jest.mock('next/router', () => ({useRouter: () => ({})}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {purchaseUserTransfer: {findFirst: jest.fn()}},
}))
jest.mock('@skillrecordings/commerce-server', () => ({}))
jest.mock('../trpc/trpc.client', () => ({
  trpc: {
    useContext: () => ({}),
    purchaseUserTransfer: {
      byId: {
        useQuery: jest.fn(),
      },
      accept: {useMutation: jest.fn()},
      cancel: {useMutation: jest.fn()},
    },
  },
}))
jest.mock('trpc/trpc.client', () => jest.requireMock('../trpc/trpc.client'), {
  virtual: true,
})
jest.mock('@skillrecordings/ui', () => ({
  Button: ({children, onClick, disabled}) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}))

beforeEach(() => {
  trpc.purchaseUserTransfer.byId.useQuery.mockReturnValue({
    data: {id: 'fixture-transfer', transferState: 'INITIATED'},
  })
})

test('SSR returns the same 404 for an unrelated viewer whether the invite exists or not', async () => {
  const invite = {
    id: 'existing-invite',
    sourceUserId: 'buyer',
    targetUserId: 'recipient',
  }
  const findFirst = prisma.purchaseUserTransfer.findFirst
  // Filter a row fixture using the production query's predicate. Dropping that
  // predicate would let the existing invite render while the missing one 404s.
  findFirst.mockImplementation(async ({where, select}) => {
    if (
      where.id !== invite.id ||
      !where.OR.some((subject) =>
        Object.entries(subject).every(
          ([field, value]) => invite[field] === value,
        ),
      )
    )
      return null
    return Object.fromEntries(
      Object.keys(select).map((field) => [field, invite[field]]),
    )
  })
  const load = (id) =>
    getServerSideProps({req: {}, params: {purchaseUserTransferId: id}})
  getToken.mockResolvedValue({sub: 'unrelated'})
  const existing = await load(invite.id)
  const missing = await load('missing-invite')
  expect(JSON.stringify(existing)).toBe(JSON.stringify(missing))
  expect(existing).toStrictEqual({notFound: true})
  expect([...findFirst.mock.calls].map((args) => [...args])).toStrictEqual(
    [invite.id, 'missing-invite'].map((id) => [
      {
        where: {
          id,
          OR: [{sourceUserId: 'unrelated'}, {targetUserId: 'unrelated'}],
        },
        select: {id: true, targetUserId: true},
      },
    ]),
  )

  getToken.mockResolvedValue({sub: 'recipient'})
  await expect(load(invite.id)).resolves.toStrictEqual({
    props: {purchaseUserTransfer: {id: invite.id}, signedInAsTargetUser: true},
  })
  getToken.mockResolvedValue(null)
  findFirst.mockClear()
  await expect(load(invite.id)).resolves.toStrictEqual({notFound: true})
  await expect(load('missing-invite')).resolves.toStrictEqual({notFound: true})
  expect(findFirst).not.toHaveBeenCalled()
})

const realTrpc = createTRPCReact()

test.each([
  [
    'accept',
    'accept this transfer',
    'Open your transfer invitation email and click Accept License to verify your email and accept the transfer.',
  ],
  [
    'cancel',
    'Cancel Transfer',
    'Sign in to the account that purchased this license to cancel the transfer.',
  ],
])(
  'a failed %s mutation reaches onError and shows the expected alert',
  async (procedure, label, copy) => {
    const onError = jest.fn()
    const fetch = jest.fn().mockResolvedValue({
      json: async () => [
        {
          error: {
            message: 'UNAUTHORIZED',
            code: -32001,
            data: {code: 'UNAUTHORIZED', httpStatus: 401},
          },
        },
      ],
    })
    const client = realTrpc.createClient({
      links: [httpBatchLink({url: '/api/trpc', fetch})],
    })
    const queryClient = new QueryClient({
      defaultOptions: {mutations: {onError}},
      logger: {log: console.log, warn: console.warn, error: jest.fn()},
    })
    trpc.purchaseUserTransfer[procedure].useMutation.mockImplementation(
      (options) =>
        realTrpc.purchaseUserTransfer[procedure].useMutation(options),
    )
    const container = document.createElement('div')
    const root = createRoot(container)
    const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    try {
      await act(async () => {
        root.render(
          <realTrpc.Provider client={client} queryClient={queryClient}>
            <QueryClientProvider client={queryClient}>
              {procedure === 'accept' ? (
                <AcceptPage
                  purchaseUserTransfer={transfer}
                  signedInAsTargetUser
                />
              ) : (
                <Transfer
                  purchaseUserTransfers={[transfer]}
                  refetch={async () => {}}
                />
              )}
            </QueryClientProvider>
          </realTrpc.Provider>,
        )
      })
      expect(container.querySelector('[role="alert"]')).toBeNull()
      await act(async () => {
        // Wait for the actual tRPC mutation to settle; act flushes its UI update.
        const settled = new Promise((resolve) => {
          const unsubscribe = queryClient
            .getMutationCache()
            .subscribe((event) => {
              if (event.type === 'updated' && event.action.type === 'error') {
                unsubscribe()
                resolve()
              }
            })
        })
        const button = [...container.querySelectorAll('button')].find(
          (button) =>
            button.textContent.trim().toLowerCase() === label.toLowerCase(),
        )
        expect(button).toBeDefined()
        button.click()
        await settled
        // React Query defers observer notifications to the next timer tick.
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls[0][0]).toContain(
        `purchaseUserTransfer.${procedure}`,
      )
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0].data.code).toBe('UNAUTHORIZED')
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(copy)
    } finally {
      await act(async () => root.unmount())
      queryClient.clear()
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    }
  },
)

const transfer = {
  id: 'fixture-transfer',
  purchaseId: 'fixture-purchase',
  transferState: 'INITIATED',
}
const plainHtml = (element) =>
  renderToStaticMarkup(element).replaceAll('&#x27;', "'")

test('a scoped-out read gives sign-in guidance without transfer details', () => {
  trpc.purchaseUserTransfer.byId.useQuery.mockReturnValue({data: null})
  trpc.purchaseUserTransfer.accept.useMutation.mockReset().mockReturnValue({})
  const html = plainHtml(<AcceptPage purchaseUserTransfer={transfer} />)
  expect(html).toContain('role="alert"')
  expect(html).toContain(
    'Please sign in to the account tied to that email and revisit this URL to accept the transfer.',
  )
  expect(html).not.toContain('accept this transfer</button>')
  expect(html).not.toContain('mailto:')
})

test.each([
  [
    transferRefusal.unverified,
    'Open your transfer invitation email and click Accept License to verify your email and accept the transfer.',
  ],
  [
    transferRefusal.expired,
    'This invitation has expired. Ask the purchaser to send a new one.',
  ],
  [transferRefusal.unavailable, 'This transfer is no longer available.'],
  [
    transferRefusal.wrongAccount,
    'Please sign in to the account tied to that email and revisit this URL to accept the transfer.',
  ],
  [
    'raw fixture error',
    "Something went wrong accepting this transfer. Please contact support and we'll sort it out.",
  ],
])('accept page gives actionable feedback for %s', (message, copy) => {
  trpc.purchaseUserTransfer.accept.useMutation.mockReturnValue({
    error: {message},
  })
  const html = plainHtml(
    <AcceptPage purchaseUserTransfer={transfer} signedInAsTargetUser />,
  )
  expect(html).toContain('role="alert"')
  expect(html).toContain(copy)
  expect(html).not.toContain(message)
})

test.each([
  [
    transferRefusal.expired,
    'This invitation has expired and can no longer be canceled.',
  ],
  [transferRefusal.unavailable, 'This transfer is no longer available.'],
  [
    transferRefusal.wrongAccount,
    'Sign in to the account that purchased this license to cancel the transfer.',
  ],
  [
    'raw fixture error',
    "Something went wrong canceling this transfer. Please contact support and we'll sort it out.",
  ],
])('owner sees cancellation feedback for %s', (message, copy) => {
  trpc.purchaseUserTransfer.cancel.useMutation.mockReturnValue({
    error: {message},
  })
  const html = plainHtml(
    <Transfer purchaseUserTransfers={[transfer]} refetch={async () => {}} />,
  )
  expect(html).toContain('role="alert"')
  expect(html).toContain(copy)
  expect(html).not.toContain(message)
})
