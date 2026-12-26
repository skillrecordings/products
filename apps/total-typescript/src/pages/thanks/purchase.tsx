import * as React from 'react'
import {GetServerSideProps} from 'next'
import Layout from '@/components/app/layout'
import {PurchaseType} from '@skillrecordings/commerce-server'
import {
  EXISTING_BULK_COUPON,
  INDIVIDUAL_TO_BULK_UPGRADE,
  NEW_BULK_COUPON,
  NEW_INDIVIDUAL_PURCHASE,
} from '@skillrecordings/types'
import {getSdk} from '@skillrecordings/database'
import {loadCheckoutReturn} from '@skillrecordings/skill-lesson/lib/get-verified-checkout-return'
import {
  CheckoutReturnThanks,
  type GuestCheckoutReturn,
} from '@skillrecordings/skill-lesson/lib/checkout-return-thanks'
import {getToken} from 'next-auth/jwt'
import {
  type OwnedCheckoutPurchase,
  projectOwnedCheckoutPurchase,
} from '@skillrecordings/skill-lesson/lib/owned-checkout-purchase'
import CopyInviteLink from '@skillrecordings/skill-lesson/team/copy-invite-link'
import Image from 'next/image'
import Balancer from 'react-wrap-balancer'
import {SanityDocument} from '@sanity/client'
import {InvoiceCard} from '@/pages/invoices'
import {MailIcon} from '@heroicons/react/solid'
import {getProduct} from '@skillrecordings/skill-lesson/path-to-purchase/products.server'
import {trpc} from '@/trpc/trpc.client'
import {isEmpty} from 'lodash'
import {Transfer} from '@/purchase-transfer/purchase-transfer'
import {paymentOptions} from '../api/skill/[...skillRecordings]'

export const getServerSideProps: GetServerSideProps = async (context) => {
  const {query, req, res} = context
  res.setHeader('Cache-Control', 'private, no-store')
  const token = await getToken({req})
  const checkout = await loadCheckoutReturn({
    stripe: paymentOptions.providers.stripe,
    subject: token?.sub,
    sessionId: query.session_id,
    purchaseId: query.purchaseId,
    provider: query.provider,
    sdk: getSdk(),
  })
  if (!checkout) return {notFound: true}
  if (checkout.kind === 'owner_fallback') {
    return {redirect: {destination: '/invoices', permanent: false}}
  }
  if (checkout.kind === 'guest') {
    return {
      props: {
        guestCheckoutReturn: {merchantChargeId: checkout.merchantChargeId},
      },
    }
  }

  const {info, purchase} = checkout
  if (!info?.email) {
    return {
      props: {
        ownerReceipt: {
          purchase: projectOwnedCheckoutPurchase(purchase, token?.sub),
          productName: purchase.product.name,
        },
      },
    }
  }
  const {email, quantity: seatsPurchased, purchaseType} = info
  const stripeProductName = info.product.name

  const product = await getProduct(purchase.productId)

  return {
    props: {
      purchase: projectOwnedCheckoutPurchase(purchase, token?.sub),
      email,
      seatsPurchased,
      purchaseType,
      bulkCouponId: purchase.bulkCouponId,
      product: product || null,
      stripeProductName,
    },
  }
}

const InlineTeamInvite = ({
  bulkCouponId,
  seatsPurchased,
  productSlug,
  productActive,
}: {
  bulkCouponId?: string
  seatsPurchased: number
  productSlug: string
  productActive: boolean
}) => {
  if (!bulkCouponId) return null

  return (
    <div className="mx-auto w-full">
      <h2 className="pb-2 text-sm font-semibold uppercase tracking-wide">
        Invite your team
      </h2>
      <div className="flex flex-col rounded-lg border border-gray-700/30 bg-gray-800 p-5 shadow-xl shadow-black/10">
        <p className="pb-2 font-semibold">
          You have purchased {seatsPurchased} seats.
        </p>
        <p className="pb-2">
          Invite your team to claim seats right away with this invite link.
          Don't worry about saving this anywhere, it will always be available on
          your{' '}
          <a
            className="font-semibold underline"
            href={`${process.env.NEXT_PUBLIC_URL}/team`}
          >
            Team page
          </a>{' '}
          once you sign in.
        </p>
        <CopyInviteLink
          bulkCouponId={bulkCouponId}
          productSlug={productSlug}
          productActive={productActive}
        />
      </div>
    </div>
  )
}

const PurchaseTransfer: React.FC<{
  bulkCouponId?: string
  purchase: {id: string}
}> = ({bulkCouponId, purchase}) => {
  const {data: purchaseUserTransfers, refetch} =
    trpc.purchaseUserTransfer.forPurchaseId.useQuery({
      id: purchase.id,
    })

  if (bulkCouponId) return null
  if (isEmpty(purchaseUserTransfers)) return null

  return (
    <div>
      <h2 className="pb-2 text-sm font-semibold uppercase tracking-wide">
        Transfer this purchase to another email address
      </h2>
      {purchaseUserTransfers && (
        <Transfer
          purchaseUserTransfers={purchaseUserTransfers}
          refetch={refetch}
        />
      )}
    </div>
  )
}

type ThankYouProps = {
  email: string
  product: SanityDocument
  title: string
  byline: JSX.Element | null
}

const ThankYou: React.FC<ThankYouProps> = ({title, byline, product, email}) => {
  return (
    <header className="mx-auto w-full">
      <div className="flex flex-col items-center gap-10 sm:flex-row">
        {product?.image && (
          <div className="flex flex-shrink-0 items-center justify-center">
            <Image
              src={product.image.url}
              alt={product.title}
              width={250}
              height={250}
            />
          </div>
        )}
        <div className="flex w-full flex-col items-start">
          <h1 className="w-full text-lg font-semibold sm:text-xl lg:text-2xl">
            <span className="block pb-4 text-sm font-semibold uppercase text-primary">
              Success!
            </span>
            <span className="w-full text-balance">{title}</span>
          </h1>
          <p className="pt-5 text-lg font-normal text-gray-100">
            <Balancer>{byline}</Balancer>
          </p>
        </div>
      </div>
    </header>
  )
}

export const LoginLink: React.FC<{email?: string}> = ({email}) => {
  return (
    <div className="relative mx-auto flex w-full items-center justify-between gap-5 overflow-hidden rounded-xl border bg-card p-7 shadow-2xl sm:p-12">
      <div className="relative z-10">
        <p className="inline-flex rounded-full bg-primary/20 px-3 py-1 text-xs font-semibold uppercase text-primary sm:text-sm">
          Final step
        </p>
        <h2 className="mx-auto text-balance py-5 text-xl font-bold sm:text-2xl lg:text-3xl">
          Please check your inbox for a <strong>login link</strong> that just
          got sent.
        </h2>
        <div className="mb-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-gray-900 shadow-lg shadow-cyan-600/20">
          <MailIcon className="h-5 w-5 flex-shrink-0 text-slate-900/40" />{' '}
          <strong className="inline-block break-all font-semibold">
            Email sent to: {email || 'the address you entered'}
          </strong>
        </div>
        <p className="mx-auto pt-5 font-medium leading-relaxed text-white/90 sm:text-base sm:leading-relaxed">
          <Balancer>
            As a final step to access the course you need to check your inbox{' '}
            {email && (
              <>
                (<strong>{email}</strong>){' '}
              </>
            )}
            where you will find an email from{' '}
            <strong>{process.env.NEXT_PUBLIC_SUPPORT_EMAIL}</strong> with a link
            to access your purchase and start learning.
          </Balancer>
        </p>
      </div>
    </div>
  )
}

const ThanksVerify: React.FC<
  React.PropsWithChildren<{
    email: string
    seatsPurchased: number
    purchaseType: PurchaseType
    bulkCouponId: string
    product: SanityDocument
    stripeProductName: string
    purchase: OwnedCheckoutPurchase | null
  }>
> = ({
  email,
  seatsPurchased,
  purchaseType,
  bulkCouponId,
  product,
  stripeProductName,
  purchase,
}) => {
  let byline = null
  let title = `Thank you for purchasing Total TypeScript ${stripeProductName}`
  let loginLink = null
  const isProductActive: boolean = product.status === 1

  let inviteTeam = (
    <InlineTeamInvite
      bulkCouponId={bulkCouponId}
      seatsPurchased={seatsPurchased}
      productSlug={product.slug}
      productActive={isProductActive}
    />
  )

  switch (purchaseType) {
    case NEW_INDIVIDUAL_PURCHASE:
      loginLink = LoginLink
      break
    case NEW_BULK_COUPON:
      byline = (
        <>
          Your purchase is for <strong>{seatsPurchased}</strong> seat
          {seatsPurchased > 1 && 's'}. You can always add more seats later when
          your team grows.
        </>
      )
      loginLink = LoginLink
      break
    case EXISTING_BULK_COUPON:
      title = `Thank you for purchasing more seats for ${
        product?.name || process.env.NEXT_PUBLIC_SITE_TITLE
      }!`
      byline = (
        <>
          Your purchase is for <strong>{seatsPurchased}</strong> additional seat
          {seatsPurchased > 1 && 's'}. You can always add more seats later when
          your team grows.
        </>
      )

      break
    case INDIVIDUAL_TO_BULK_UPGRADE:
      title = `Thank you for purchasing more seats for ${
        product?.name || process.env.NEXT_PUBLIC_SITE_TITLE
      }!`
      byline = (
        <>
          Your purchase is for <strong>{seatsPurchased}</strong> additional seat
          {seatsPurchased > 1 && 's'}. You can always add more seats later when
          your team grows.
        </>
      )

      break
  }

  return (
    <>
      <Layout footer={null} meta={{title: 'Purchase Successful'}}>
        <main className="mx-auto flex w-full max-w-screen-md flex-col gap-8 px-5 py-24">
          <ThankYou
            title={title}
            byline={byline}
            product={product}
            email={email}
          />
          {inviteTeam && inviteTeam}
          {loginLink && loginLink({email})}
          {purchase?.merchantChargeId && (
            <div>
              <h2 className="pb-2 text-sm font-semibold uppercase tracking-wide">
                Get your invoice
              </h2>
              <InvoiceCard
                purchase={{product: {name: stripeProductName}, ...purchase}}
              />
            </div>
          )}
          {purchase && <PurchaseTransfer purchase={purchase} />}
        </main>
      </Layout>
    </>
  )
}

type CheckoutPageProps =
  | {guestCheckoutReturn: GuestCheckoutReturn}
  | {ownerReceipt: {purchase: OwnedCheckoutPurchase; productName: string}}
  | React.ComponentProps<typeof ThanksVerify>

export default function CheckoutPage(props: CheckoutPageProps) {
  if ('guestCheckoutReturn' in props) {
    return (
      <Layout footer={null} meta={{title: 'Purchase Successful'}}>
        <CheckoutReturnThanks {...props.guestCheckoutReturn} />
      </Layout>
    )
  }
  if ('ownerReceipt' in props) {
    const {purchase, productName} = props.ownerReceipt
    return (
      <Layout footer={null} meta={{title: 'Purchase Successful'}}>
        <main className="mx-auto max-w-2xl px-5 py-16">
          <h1 className="mb-6 text-3xl font-bold">
            Thank you for your purchase
          </h1>
          {purchase.merchantChargeId && (
            <InvoiceCard
              purchase={{...purchase, product: {name: productName}}}
            />
          )}
        </main>
      </Layout>
    )
  }
  return <ThanksVerify {...props} />
}
