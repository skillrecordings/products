/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {transferRefusal} from '@skillrecordings/skill-lesson/lib/transfer-acceptance'
import AcceptPage from '../pages/transfer/[purchaseUserTransferId]'
import {trpc} from '../trpc/trpc.client'
import {Transfer} from './purchase-transfer'

jest.mock(
  'components/app/layout',
  () => ({__esModule: true, default: ({children}) => children}),
  {virtual: true},
)
jest.mock('next/router', () => ({useRouter: () => ({})}))
jest.mock('next-auth/jwt', () => ({}))
jest.mock('@skillrecordings/database', () => ({}))
jest.mock('@skillrecordings/commerce-server', () => ({}))
jest.mock('../trpc/trpc.client', () => ({
  trpc: {
    useContext: () => ({}),
    purchaseUserTransfer: {
      byId: {
        useQuery: () => ({
          data: {id: 'fixture-transfer', transferState: 'INITIATED'},
        }),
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
  Button: ({children}) => <button>{children}</button>,
}))

const transfer = {
  id: 'fixture-transfer',
  purchaseId: 'fixture-purchase',
  transferState: 'INITIATED',
}
const plainHtml = (element) =>
  renderToStaticMarkup(element).replaceAll('&#x27;', "'")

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
    "Something went wrong accepting this transfer. Please reply to your invitation email and we'll sort it out.",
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
