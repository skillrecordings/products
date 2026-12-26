import React from 'react'
import {GetServerSideProps} from 'next'
import type {
  CommerceProps,
  SanityProduct,
} from '@skillrecordings/commerce-server/dist/@types'
import {
  convertToSerializeForNextResponse,
  propsForCommerce,
} from '@skillrecordings/commerce-server'
import {getToken} from 'next-auth/jwt'
import {getProductBySlug} from '@skillrecordings/skill-lesson/path-to-purchase/products.server'
import PurchasedProductTemplate from 'templates/purchased-product-template'
import {getSdk} from '@skillrecordings/database'
import {PriceCheckProvider} from '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context'
import {getWorkshop} from 'lib/workshops'
import {Module} from '@skillrecordings/skill-lesson/schemas/module'
import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'
import {MDXRemoteSerializeResult} from 'next-mdx-remote'
import ProductTemplate from 'templates/product-template'
import {getAvailableBonuses} from 'lib/available-bonuses'
import {Product} from 'lib/products'
import {getNotForSale, NotForSale} from 'lib/not-for-sale'

export const getServerSideProps: GetServerSideProps = async (context) => {
  const {req, query, params} = context
  const {getPurchaseDetails} = getSdk()
  const slug = params?.slug as string

  // Redirect megabundle-2024 -> megabundle-2025, preserving query params
  if (slug === 'megabundle-2024') {
    const {slug: _, ...queryWithoutSlug} = query
    const queryString = new URLSearchParams(
      queryWithoutSlug as Record<string, string>,
    ).toString()
    return {
      redirect: {
        destination: `/products/megabundle-2025${
          queryString ? `?${queryString}` : ''
        }`,
        permanent: false,
      },
    }
  }

  const availableBonuses = await getAvailableBonuses()
  const token = await getToken({req})
  let product = await getProductBySlug(slug)

  // Sanity's cache can say null for a product it has, so ask again without it.
  if (!product) {
    product = await getProductBySlug(slug, {useCdn: false})
  }

  if (!product) {
    console.error(`Product not found for slug: ${slug}`)
    return {
      notFound: true,
    }
  }

  const workshop = await getWorkshop(params?.slug as string)
  const mdx = product.body ? await serializeMDX(product.body) : null
  const notForSale = await getNotForSale(product.productId)

  const commerceProps = await propsForCommerce({
    query,
    token,
    products: [product],
  })

  if (!token?.sub) {
    return {
      props: {
        ...commerceProps.props,
        workshop,
        product,
        mdx,
        availableBonuses,
        notForSale,
      },
    }
  }

  const purchaseForProduct = commerceProps.props.purchases?.find(
    (purchase: Purchase) => {
      return purchase.productId === product.productId
    },
  )

  if (!purchaseForProduct) {
    return {
      props: {
        ...commerceProps.props,
        workshop,
        availableBonuses,
        product,
        notForSale,
      },
    }
  }

  const {purchase, existingPurchase} = await getPurchaseDetails(
    purchaseForProduct.id,
    token.sub,
  )

  return {
    props: {
      ...commerceProps.props,
      hasPurchasedCurrentProduct: Boolean(purchase),
      existingPurchase: convertToSerializeForNextResponse(existingPurchase),
      product,
      workshop,
      notForSale,
    },
  }
}

export type Purchase = {
  id: string
  status: 'Valid' | 'Refunded' | 'Disputed' | 'Pending' | 'Restricted'
  merchantChargeId: string | null
  bulkCoupon: {id: string; maxUses: number; usedCount: number} | null
  product: {id: string; name: string; status: number}
  productId: string
  userId: string
  createdAt: string
  totalAmount: number
}

export type ProductPageProps = {
  userId: string
  product: Product
  existingPurchase: {id: string; product: {id: string; name: string}}
  purchases: Purchase[]
  hasPurchasedCurrentProduct: boolean
  workshop?: Module
  mdx?: MDXRemoteSerializeResult
  availableBonuses?: any[]
  notForSale?: NotForSale | null
} & CommerceProps

const ProductPage: React.FC<ProductPageProps> = (props) => {
  const {hasPurchasedCurrentProduct} = props

  return (
    <>
      {hasPurchasedCurrentProduct ? (
        <PriceCheckProvider purchasedProductIds={[props.product.productId]}>
          <PurchasedProductTemplate {...props} />
        </PriceCheckProvider>
      ) : (
        <ProductTemplate
          mdx={props.mdx as MDXRemoteSerializeResult}
          {...props}
        />
      )}
    </>
  )
}

export default ProductPage
