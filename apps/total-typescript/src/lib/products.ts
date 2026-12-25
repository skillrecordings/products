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

const fetchProduct = async (slugOrId: string) =>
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
              ...,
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
  )

/** Throws when there is no such product. */
export async function getProduct(slugOrId: string): Promise<Product> {
  return ProductSchema.parse(await fetchProduct(slugOrId))
}

/** Null when there is no such product. Still throws when it can't be read. */
export async function findProduct(slugOrId: string): Promise<Product | null> {
  // Sanity now and then answers null for a product it has, so ask twice.
  const product =
    (await fetchProduct(slugOrId)) || (await fetchProduct(slugOrId))
  return ProductSchema.nullable().parse(product)
}
