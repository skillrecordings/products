import * as React from 'react'
import {GetServerSideProps} from 'next'
import Layout from 'components/app/layout'
import {PurchaseType} from '@skillrecordings/commerce-server'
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
import Image from 'next/legacy/image'
import Balancer from 'react-wrap-balancer'
import {InvoiceCard} from 'pages/invoices'
import {getProduct, Product} from 'lib/products'
import {isEmpty} from 'lodash'
import {Transfer} from 'purchase-transfer/purchase-transfer'
import {trpc} from 'trpc/trpc.client'
import {getPostPurchaseThanksText} from 'utils/get-post-purchase-thanks-text'
import {paymentOptions} from 'pages/api/skill/[...skillRecordings]'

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
    <div className="mx-auto w-full px-5">
      <h2 className="pb-2 text-sm font-medium">Invite your team</h2>
      <div className="flex flex-col rounded-lg border border-indigo-600/50 p-5">
        <p className="pb-2 font-semibold text-white">
          You have purchased {seatsPurchased} seats.
        </p>
        <p className="pb-2 text-sm">
          Invite your team to claim seats right away with this invite link.
          Don't worry about saving this anywhere, it will always be available on
          your{' '}
          <a
            className="font-semibold underline"
            href={`${process.env.NEXT_PUBLIC_URL}/team`}
          >
            Team page
          </a>{' '}
          once you log in.
        </p>
        <CopyInviteLink
          className="[&_[data-sr-button]]:bg-gray-900/75 [&_[data-sr-button]]:text-primary [&_[data-sr-button]]:text-white [&_[data-sr-button]]:hover:bg-gray-900 [&_[data-sr-button]]:dark:bg-gray-900/75 [&_[data-sr-button]]:dark:text-white [&_[data-sr-button]]:dark:hover:bg-gray-900  [&_input]:border-transparent [&_input]:bg-gray-900 [&_input]:text-sm [&_input]:font-medium [&_input]:dark:bg-gray-900"
          bulkCouponId={bulkCouponId}
          productSlug={productSlug}
          productActive={productActive}
        />
      </div>
    </div>
  )
}

type ThankYouProps = {
  email: string
  product: Product
  title: string
  byline: JSX.Element | null
}

const ThankYou: React.FC<ThankYouProps> = ({title, byline, product, email}) => {
  return (
    <header className="flex w-full flex-col items-center justify-center">
      <div className="flex flex-col items-center">
        {product?.image && (
          <div className="flex flex-shrink-0 items-center justify-center">
            <Image
              className="overflow-hidden rounded-full"
              src={product.image.url}
              alt={product.title}
              quality={100}
              width={200}
              height={200}
              priority
            />
          </div>
        )}
        <div className="flex flex-col items-center pt-8 text-center">
          <h1 className="font-heading max-w-sm text-lg font-medium sm:text-xl lg:text-2xl">
            <span className="font-heading block pb-2 text-sm font-black uppercase text-primary dark:text-emerald-300">
              Success!
            </span>
            <Balancer>{title}</Balancer>
          </h1>
          <p className="pt-5 font-medium">{byline}</p>
        </div>
      </div>
    </header>
  )
}

const ThanksVerify: React.FC<
  React.PropsWithChildren<{
    email: string
    seatsPurchased: number
    purchaseType: PurchaseType
    bulkCouponId: string
    product: Product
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
  const isProductActive: boolean = product.state === 'active'
  let inviteTeam = (
    <InlineTeamInvite
      bulkCouponId={bulkCouponId}
      seatsPurchased={seatsPurchased}
      productSlug={product.slug}
      productActive={isProductActive}
    />
  )

  const {title, byline, loginLink} = getPostPurchaseThanksText({
    purchaseType,
    product,
    seatsPurchased,
    stripeProductName,
  })

  return (
    <>
      <Layout meta={{title: 'Purchase Successful'}}>
        <main className="mx-auto flex w-full max-w-screen-lg flex-col-reverse sm:flex-grow lg:grid lg:grid-cols-9 lg:py-8">
          <div className="col-span-4 flex w-full flex-col items-center justify-center px-5 pb-16 pt-10 sm:px-10 lg:py-16">
            <ThankYou
              title={title}
              byline={byline}
              product={product}
              email={email}
            />
            {purchase?.merchantChargeId && (
              <div className="w-full max-w-md pt-8">
                <h3 className="pb-2 text-sm font-medium">Your invoice</h3>
                <InvoiceCard
                  target="_blank"
                  className="w-full p-4 [&_[data-content]]:flex-col [&_[data-content]]:items-start"
                  purchase={{product: {name: stripeProductName}, ...purchase}}
                />
              </div>
            )}
            {purchase && <PurchaseTransfer purchase={purchase} />}
          </div>
          <div className="col-span-5 flex flex-col items-center justify-center bg-gradient-to-tr from-primary to-indigo-500 pb-10 pt-16 text-primary-foreground selection:bg-gray-900 sm:pb-24 sm:pt-24 lg:rounded-md">
            <div className="flex max-w-screen-sm flex-col gap-10 sm:px-10 lg:px-16">
              {loginLink && loginLink({email})}
              {inviteTeam && inviteTeam}
            </div>
          </div>
        </main>
      </Layout>
    </>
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
    <div className="pt-5">
      {purchaseUserTransfers && (
        <Transfer
          className="[&_] flex w-full items-start rounded-lg border border-gray-100 bg-white p-4 dark:border-gray-800 dark:bg-gray-900 [&_[data-content]]:flex-col [&_[data-content]]:items-start [&_h2]:text-lg [&_h2]:leading-tight [&_p]:text-sm"
          purchaseUserTransfers={purchaseUserTransfers}
          refetch={refetch}
        />
      )}
    </div>
  )
}

type CheckoutPageProps =
  | {guestCheckoutReturn: GuestCheckoutReturn}
  | {ownerReceipt: {purchase: OwnedCheckoutPurchase; productName: string}}
  | React.ComponentProps<typeof ThanksVerify>

export default function CheckoutPage(props: CheckoutPageProps) {
  if ('guestCheckoutReturn' in props) {
    return (
      <Layout meta={{title: 'Purchase Successful'}}>
        <CheckoutReturnThanks {...props.guestCheckoutReturn} />
      </Layout>
    )
  }
  if ('ownerReceipt' in props) {
    const {purchase, productName} = props.ownerReceipt
    return (
      <Layout meta={{title: 'Purchase Successful'}}>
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
