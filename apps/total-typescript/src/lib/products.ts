import z from 'zod'
import groq from 'groq'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'

export const ProductSchema = z.object({
  _id: z.string(),
  _type: z.string(),
  _updatedAt: z.string(),
  _createdAt: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  slug: z.string(),
  image: z
    .object({
      url: z.string(),
      alt: z.string().optional(),
    })
    .optional(),
  ogImage: z.string().optional().nullable(),
  action: z.string().optional().nullable(),
  productId: z.string().optional(),
  body: z.nullable(z.string()).optional(),
  type: z.enum(['live', 'self-paced']),
  state: z.enum(['draft', 'active', 'unavailable', 'archived']),
  modules: z.array(z.any()).optional(),
  upgradableTo: z.any(),
  welcomeVideo: z
    .object({
      muxPlaybackId: z.string(),
      poster: z.string().optional().nullable(),
    })
    .nullable(),
  features: z.array(
    z
      .object({
        value: z.string(),
        icon: z.string().optional().nullable(),
      })
      .optional()
      .nullable(),
  ),
})

export const ProductsSchema = z.array(ProductSchema)

export type Product = z.infer<typeof ProductSchema>

const fetchProduct = async (slugOrId: string, options?: {useCdn: boolean}) =>
  await sanityClient.fetch(
    groq`*[_type == "product" && slug.current == $slugOrId || productId == $slugOrId][0] {
        _id,
        _type,
        _updatedAt,
        _createdAt,
        productId,
        title,
        description,
        type,
        image,
        action,
        ogImage,
        state,
        type,
        "slug": slug.current,
        body,
        "welcomeVideo": welcomeVideo->{"muxPlaybackId":muxAsset.muxPlaybackId, poster},
        upgradableTo[0]->{
          ...,
          modules[]->{
            ...,
            "description": "",
            "image": image.asset->{url}, 
          }
        },
        modules[]->{
          ...,
          "slug": slug.current,
          "totalLessons": count(resources[@->._type in ['section']]->resources[@->._type in ['exercise', 'explainer', 'lesson', 'interview']]),
          "totalInterviews": count(resources[@->._type in ['interview']]),
          "image": image.asset->{url},
          "instructors": contributors[@.role == 'instructor'].contributor->{
              _id,
              name,
              bio,
              picture {
                "url": asset->url,
                alt
              }, 
              "slug": slug.current,
          },
        },
        "features": features[]{
        ...
      },
        
  }`,
    {slugOrId},
    options,
  )

/** Throws when there is no such product. */
export async function getProduct(slugOrId: string): Promise<Product> {
  return ProductSchema.parse(await fetchProduct(slugOrId))
}

/** Null when there is no such product. Still throws when it can't be read. */
export async function findProduct(slugOrId: string): Promise<Product | null> {
  // Sanity's cache can say null for a product it has, so ask again without it.
  const product =
    (await fetchProduct(slugOrId)) ||
    (await fetchProduct(slugOrId, {useCdn: false}))
  return ProductSchema.nullable().parse(product)
}
