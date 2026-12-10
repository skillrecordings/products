import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Invoice, {getServerSideProps} from '../pages/invoices/[merchantChargeId]'
import {InvoiceCard} from '../pages/invoices'
import {trpc} from '../trpc/trpc.client'

jest.mock(
  '@/components/layout',
  () => ({
    __esModule: true,
    default: ({children}) => children,
  }),
  {virtual: true},
)
jest.mock('next/router', () => ({useRouter: () => ({push: jest.fn()})}))
jest.mock('next-auth/jwt', () => ({}))
jest.mock('@skillrecordings/database', () => ({}))
jest.mock('@skillrecordings/commerce-server', () => ({}))
jest.mock('@skillrecordings/ability', () => ({}))
jest.mock('../trpc/trpc.client', () => ({
  trpc: {
    invoices: {getChargeDetails: {useQuery: jest.fn()}},
    purchaseUserTransfer: {forPurchaseId: {useQuery: () => ({})}},
  },
}))

test.each(['emailed invoice', 'checkout InvoiceCard'])(
  'renders the guest invoice from %s',
  async (entry) => {
    const merchantChargeId = '9ead9899-c62a-412f-a548-06a97eb178ad'
    const product = {name: 'Fixture Course'}
    const href =
      entry === 'checkout InvoiceCard'
        ? renderToStaticMarkup(
            <InvoiceCard
              purchase={{
                merchantChargeId,
                product,
                totalAmount: 5,
                createdAt: new Date(0),
              }}
            />,
          ).match(/href="([^"]+)"/)?.[1]
        : `/invoices/${merchantChargeId}`
    expect(href).toBe(`/invoices/${merchantChargeId}`)
    const page = await getServerSideProps({
      query: {merchantChargeId: href?.split('/').pop()},
    })
    expect(page).toEqual({props: {merchantChargeId}})
    trpc.invoices.getChargeDetails.useQuery.mockReturnValue({
      status: 'success',
      data: {
        state: 'SUCCESS',
        result: {
          product,
          charge: {
            customer: {name: 'Fixture Buyer', email: 'buyer@example.test'},
            created: 0,
            amount: 500,
            currency: 'usd',
            status: 'succeeded',
            refunded: false,
          },
          quantity: 1,
          bulkCoupon: false,
        },
      },
    })
    const html = renderToStaticMarkup(
      <Invoice merchantChargeId={merchantChargeId} />,
    )
    expect(html).toContain('Fixture Buyer')
    expect(html).toContain('Fixture Course')
    expect(html).toContain('$5.00')
    expect(trpc.invoices.getChargeDetails.useQuery).toHaveBeenLastCalledWith({
      merchantChargeId,
    })
  },
)
