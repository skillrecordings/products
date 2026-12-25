import * as React from 'react'
import type {RedeemProblem} from './redeem-full-price-coupon'

/** How to reach us, to finish a sentence with. */
export const ContactSupport = () => {
  const email = process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  return email ? (
    <>
      email{' '}
      <a href={`mailto:${email}`} className="underline">
        {email}
      </a>
    </>
  ) : (
    <>reply to any email you have had from us</>
  )
}

/** Tells someone whose claim didn't work what to do next. */
export const RedeemProblemMessage = ({problem}: {problem: RedeemProblem}) => {
  switch (problem) {
    case 'dead-link':
      return (
        <>
          This link no longer works. If you need help, <ContactSupport />.
        </>
      )
    case 'already-owned':
      return (
        <>
          This email address already has access, so just log in with it. If you
          need help, <ContactSupport />.
        </>
      )
    case 'failed':
      return (
        <>
          That didn&apos;t work. Please try again in a minute. If it still
          doesn&apos;t work, <ContactSupport />.
        </>
      )
  }
}
