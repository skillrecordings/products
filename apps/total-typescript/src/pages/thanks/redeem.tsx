import * as React from 'react'
import {getClaimedEmail} from '@skillrecordings/skill-lesson/path-to-purchase/claimed-email'
import Layout from '@/components/app/layout'
import {LoginLink} from './purchase'

const ThanksRedeem = () => {
  const email = getClaimedEmail()
  return (
    <Layout footer={null} survey={false}>
      <main className="flex flex-grow flex-col items-center justify-center px-5 pb-16 pt-5">
        <div className="mx-auto w-full max-w-3xl">
          <h1 className="w-full pb-3 font-semibold uppercase tracking-wide">
            Success!
          </h1>
          <LoginLink email={email} />
        </div>
      </main>
    </Layout>
  )
}

export default ThanksRedeem
