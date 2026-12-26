import groq from 'groq'
import {prisma} from '@skillrecordings/database'
import {sanityClient} from 'utils/sanity-client'

type Bundle = {
  title: string
  slug: string
  productId: string | null
  modules: string[] | null
}

export type NotForSale = {partOf: {title: string; slug: string} | null}

// The price box needs a price, and checkout needs one from Stripe.
const isForSale = async (productId?: string | null) =>
  Boolean(
    productId &&
      (await prisma.product.findFirst({
        where: {
          id: productId,
          prices: {some: {status: 1}},
          merchantProducts: {
            some: {status: 1, merchantPrices: {some: {status: 1}}},
          },
        },
        select: {id: true},
      })),
  )

const getBundleOnSale = async (productId: string) => {
  const product: {modules: string[] | null; bundles: Bundle[] | null} | null =
    await sanityClient.fetch(
      groq`*[_type == "product" && productId == $productId][0]{
        "modules": modules[]._ref,
        "bundles": upgradableTo[@->state == "active"]->{
          title,
          "slug": slug.current,
          productId,
          "modules": modules[]._ref
        }
      }`,
      {productId},
    )
  const modules = product?.modules || []
  if (modules.length === 0) return null

  // A product can lead to a bundle that doesn't have everything in it.
  for (const bundle of product?.bundles || []) {
    const hasEverything = modules.every((id) => bundle.modules?.includes(id))
    if (hasEverything && (await isForSale(bundle.productId))) {
      return {title: bundle.title, slug: bundle.slug}
    }
  }
  return null
}

/**
 * Says when a product has no price anyone could pay, whatever its state is.
 * Returns null when it can be bought, or when that can't be checked.
 */
export const getNotForSale = async (
  productId?: string | null,
): Promise<NotForSale | null> => {
  if (!productId) return null
  try {
    if (await isForSale(productId)) return null
  } catch {
    console.error('product_for_sale_check_failed')
    return null
  }
  try {
    return {partOf: await getBundleOnSale(productId)}
  } catch {
    console.error('product_bundle_check_failed')
    return {partOf: null}
  }
}
