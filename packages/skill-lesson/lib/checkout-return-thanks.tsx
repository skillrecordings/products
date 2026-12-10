import * as React from 'react'
import Link from 'next/link'

export type GuestCheckoutReturn = {
  merchantChargeId: string
}

export function CheckoutReturnThanks({merchantChargeId}: GuestCheckoutReturn) {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16 text-center">
      <h1 className="text-3xl font-bold">Thank you for your purchase</h1>
      <p className="mt-4">Check your inbox for your sign-in link.</p>
      <Link
        className="mt-6 inline-block underline"
        href={`/invoices/${encodeURIComponent(merchantChargeId)}`}
      >
        View invoice
      </Link>
    </main>
  )
}
