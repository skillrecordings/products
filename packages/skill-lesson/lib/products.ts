import groq from 'groq'
import {sanityClient} from '../utils/sanity-client'
import {ANY_DOCUMENT_QUERY} from '../utils/sanity-read-client'

const productsQuery = groq`*[_type == "pricing"][0] {
  title,
  subtitle,
  "products": products[]->{
  "name": title,
  productId,
  description,
  action,
  image {
    url,
    alt
  },
  modules[]->{
    title,
    "image": image.asset->{url, alt},
    state
  },
  features[]{
    value
  }
  }
}`

export const getActiveProducts = async () =>
  (await sanityClient.fetch(productsQuery)) || {
    products: [
      {
        name: 'Pro',
        productId: process.env.NEXT_PUBLIC_DEFAULT_PRODUCT_ID,
      },
    ],
  }

/** Throws when Sanity can't be read, so a purchase never looks missing. */
export const getProducts = async (productIds: string[]) => {
  const {hasContent, products} = await sanityClient.fetch(
    groq`{
    "hasContent": ${ANY_DOCUMENT_QUERY} > 0,
    "products": *[_type == 'product' && productId in $productIds][]{
    _id,
    productId,
    "modules" : modules[]->{
    _id,
    "features" : features[]{
    value
   },
    "slug": slug.current}
    }}`,
    {
      productIds,
    },
  )
  // A client that may not read a dataset gets empty lists, not an error.
  if (!hasContent) throw new Error('Sanity returned no content at all')
  return products
}

export const getAllProducts = async () => {
  const products = await sanityClient.fetch(
    groq`*[_type == 'product'][] | order(_createdAt desc){
    _id,
    _createdAt,
    title,
    description,
    productId,
    state,
    type,
    "slug": slug.current,
    image {
      url,
      alt
    },
    "modules" : modules[]->{
      title,
      moduleType,
      "slug": slug.current,
      "image": image.asset->{url},
      state,
    },
    "bonuses": *[_type == 'bonus'][]{...},
    "features" : features[]{
    value
   }
    }`,
  )
  return products
}

export const getModuleProducts = async (productIds: string[]) => {
  const {hasContent, products} = await sanityClient.fetch(
    groq`{
    "hasContent": ${ANY_DOCUMENT_QUERY} > 0,
    "products": *[_type == "module" && moduleType == 'workshop' && !(null in resources[].productId)] | order(_createdAt desc) {
    _id,
    resources,
    "productId": resources[@._type == 'product'][0].productId,
    }}`,
    {
      productIds,
    },
  )
  if (!hasContent) throw new Error('Sanity returned no content at all')
  return products.map((product: any) => {
    // product can also be a module with product resource
    // TODO: adjust logic in here: https://github.com/skillrecordings/products/blob/main/packages/skill-lesson/utils/ability.ts#L72
    // so that this object doesn't have to be reshaped
    return {...product, modules: [product]}
  })
}

export const getProduct = async (productId: string) => {
  const product = await sanityClient.fetch(
    groq`*[_type == 'product' && productId == $productId][0] {
     "name": title,
     slug,
     "image": image.asset->{url, alt},
     state
    }`,
    {
      productId,
    },
  )
  return product
}
