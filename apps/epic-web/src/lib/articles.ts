import {sanityClient} from '../utils/sanity-client'
import groq from 'groq'
import z from 'zod'
import {ContributorSchema} from './contributors'
import {getVisibility, isListed, isOpenByAddress} from './course-rows'
import * as mysql from 'mysql2/promise'
// import * as Sentry from '@sentry/nextjs'

const access: mysql.ConnectionOptions = {
  uri: process.env.COURSE_BUILDER_DATABASE_URL,
}

const fetchContributorFromSanityByUserId = async (
  userId: string,
): Promise<z.infer<typeof ContributorSchema> | null> => {
  try {
    // `[0...1]`: an author without a profile is normal here. An empty list,
    // unlike a null, can use a recent check.
    const [contributor] = await sanityClient.fetch(
      groq`*[_type == "contributor" && userId == $userId][0...1] {
        _id,
        _type,
        _updatedAt,
        _createdAt,
        name,
        "slug": slug.current,
        bio,
        links[] {
          url, label
        },
        picture {
          "url": asset->url,
          alt
        }
      }`,
      {userId},
    )
    if (contributor && contributor._id) {
      return ContributorSchema.parse(contributor)
    }
  } catch (err) {
    console.error('Error fetching contributor from Sanity', err)
  }
  return null
}

export const ArticlePostSchema = z.object({
  id: z.string().nullish(),
  organizationId: z.string().nullish(),
  createdByOrganizationMembershipId: z.string().nullish(),
  type: z.literal('post').nullish(),
  createdById: z.string().nullish(),
  fields: z.object({
    body: z.string().nullish(),
    slug: z.string().nullish(),
    state: z.enum(['draft', 'published']).nullish(),
    title: z.string().nullish(),
    github: z.string().nullish(),
    postType: z.literal('article').nullish(),
    visibility: z.string().nullish(),
    description: z.string().nullish(),
    thumbnailTime: z.number().nullish(),
  }),
  currentVersionId: z.string().nullish(),
  createdAt: z.date().nullish(),
  updatedAt: z.date().nullish(),
  deletedAt: z.date().nullish(),
})

export type ArticlePost = z.infer<typeof ArticlePostSchema>

export const ArticlePostsSchema = z.array(ArticlePostSchema)

export type ArticlePosts = z.infer<typeof ArticlePostsSchema>

export const ArticleSchema = z.object({
  _id: z.string(),
  _type: z.string(),
  _updatedAt: z.string(),
  _createdAt: z.string(),
  title: z.string(),
  slug: z.string(),
  description: z.nullable(z.string()).optional(),
  /** Only an article from the course database has one. */
  visibility: z.enum(['public', 'unlisted', 'private']).nullish(),
  body: z.string(),
  state: z.enum(['published', 'draft']),
  author: ContributorSchema.optional().nullable(),
  image: z
    .object({
      width: z.number(),
      height: z.number(),
      secure_url: z.string(),
    })
    .partial()
    .optional()
    .nullable(),
  ogImage: z
    .object({
      secure_url: z.string(),
    })
    .partial()
    .optional()
    .nullable(),
  resources: z.any().array().nullable(),
})

export const ArticlesSchema = z.array(ArticleSchema)

export type Article = z.infer<typeof ArticleSchema>

const transformArticlePost = async (post: ArticlePost): Promise<Article> => {
  let author: z.infer<typeof ContributorSchema> | null = null

  if (post.createdById) {
    author = await fetchContributorFromSanityByUserId(post.createdById)
  }

  return {
    _id: post.id || '',
    _type: 'article',
    _updatedAt: post.updatedAt ? new Date(post.updatedAt).toISOString() : '',
    _createdAt: post.createdAt ? new Date(post.createdAt).toISOString() : '',
    title: post.fields.title || '',
    slug: post.fields.slug || '',
    description: post.fields.description || null,
    visibility: getVisibility(post.fields.visibility),
    body: post.fields.body || '',
    state: post.fields.state || 'draft',
    author,
    image: null,
    ogImage: null,
    resources: [],
  }
}

export const getAllArticles = async (): Promise<Article[]> => {
  const connection = await mysql.createConnection(access)
  return readAllArticles(connection).finally(() => connection.end())
}

const readAllArticles = async (
  connection: mysql.Connection,
): Promise<Article[]> => {
  const [rows] = await connection.execute(
    'SELECT * FROM zEW_ContentResource WHERE JSON_EXTRACT(fields, "$.postType") = ? AND JSON_EXTRACT(fields, "$.state") = ?',
    ['article', 'published'],
  )

  const articlePosts = ArticlePostsSchema.parse(
    (rows as any[]).filter(isListed),
  )

  const data =
    await sanityClient.fetch(groq`*[_type == "article" && state == "published"] | order(_createdAt desc) {
        _id,
        _type,
        _updatedAt,
        _createdAt,
        title,
        state,
        "slug": slug.current,
        description,
        body,
        image,
        ogImage,
        "author": contributors[@.role == 'author'][0].contributor->{
          _id,
          _type,
          _updatedAt,
          _createdAt,
          name,
          bio,
          links[] {
            url, label
          },
          picture {
              "url": asset->url,
              alt
          },
          "slug": slug.current,
        },
        resources[]->{
          ...
        }
  }`)

  console.log('DATA---', data[0])

  const articleDocuments = ArticlesSchema.parse(data)

  // Transform articlePosts to match ArticleSchema format and fetch videos
  const transformedArticlePosts = await Promise.all(
    articlePosts.map(async (post) => {
      const article = await transformArticlePost(post)

      // Fetch related videos from the database
      if (post.id) {
        try {
          const [videoRows] = await connection.execute(
            `
            SELECT
              resource.id,
              resource.fields
            FROM
              zEW_ContentResourceResource crr
            JOIN
              zEW_ContentResource resource ON crr.resourceId = resource.id
            WHERE
              crr.resourceOfId = ?
              AND resource.type = 'videoResource'
              AND crr.deletedAt IS NULL
              AND resource.deletedAt IS NULL
            LIMIT 1
            `,
            [post.id],
          )

          if (Array.isArray(videoRows) && videoRows.length > 0) {
            const videoRow = videoRows[0] as any
            const videoFields =
              typeof videoRow.fields === 'string'
                ? JSON.parse(videoRow.fields)
                : videoRow.fields || {}

            // Format video resource to match expected structure
            article.resources = [
              {
                _id: videoRow.id,
                type: 'videoResource',
                fields: {
                  muxPlaybackId: videoFields.muxPlaybackId || null,
                  transcript:
                    videoFields.transcript?.text ||
                    videoFields.castingwords?.transcript ||
                    null,
                  poster: videoFields.poster || null,
                  duration: videoFields.duration || null,
                },
              },
            ]
          }
        } catch (error) {
          console.error(
            '[getAllArticles] Error fetching video for article:',
            error,
          )
        }
      }

      return article
    }),
  )

  // Merge and sort by createdAt
  const allArticles = ArticlesSchema.parse(
    [...articleDocuments, ...transformedArticlePosts].sort(
      (a, b) =>
        new Date(b._createdAt).getTime() - new Date(a._createdAt).getTime(),
    ),
  )

  return allArticles
}

export const getArticle = async (slug: string): Promise<Article | null> => {
  const connection = await mysql.createConnection(access)

  const [rows] = await connection.execute(
    'SELECT * FROM zEW_ContentResource WHERE JSON_EXTRACT(fields, "$.postType") = ? AND JSON_EXTRACT(fields, "$.slug") = ? AND JSON_EXTRACT(fields, "$.state") = ?',
    ['article', slug, 'published'],
  )

  const [articlePost] = ArticlePostsSchema.parse(
    (rows as any[]).filter(isOpenByAddress),
  )

  if (articlePost) {
    const article = await transformArticlePost(articlePost)

    // Fetch related videos from the database
    if (articlePost.id) {
      try {
        const [videoRows] = await connection.execute(
          `
          SELECT
            resource.id,
            resource.fields
          FROM
            zEW_ContentResourceResource crr
          JOIN
            zEW_ContentResource resource ON crr.resourceId = resource.id
          WHERE
            crr.resourceOfId = ?
            AND resource.type = 'videoResource'
            AND crr.deletedAt IS NULL
            AND resource.deletedAt IS NULL
          LIMIT 1
          `,
          [articlePost.id],
        )

        if (Array.isArray(videoRows) && videoRows.length > 0) {
          const videoRow = videoRows[0] as any
          const videoFields =
            typeof videoRow.fields === 'string'
              ? JSON.parse(videoRow.fields)
              : videoRow.fields || {}

          // Format video resource to match expected structure
          article.resources = [
            {
              _id: videoRow.id,
              type: 'videoResource',
              fields: {
                muxPlaybackId: videoFields.muxPlaybackId || null,
                transcript:
                  videoFields.transcript?.text ||
                  videoFields.castingwords?.transcript ||
                  null,
                poster: videoFields.poster || null,
                duration: videoFields.duration || null,
              },
            },
          ]
        }
      } catch (error) {
        console.error('[getArticle] Error fetching video for article:', error)
      }
    }

    await connection.end()
    return article
  }

  await connection.end()

  const article = await sanityClient.fetch(
    groq`*[_type == "article" && slug.current == $slug && state == "published"][0] {
        _id,
        _type,
        _updatedAt,
        _createdAt,
        title,
        state,
        "slug": slug.current,
        description,
        body,
        image,
        ogImage,
        "author": contributors[@.role == 'author'][0].contributor->{
          _id,
          _type,
          _updatedAt,
          _createdAt,
          name,
          bio,
          links[] {
            url, label
          },
          picture {
              "url": asset->url,
              alt
          },
          "slug": slug.current,
        },
        resources[]->{
          ...
        }
    }`,
    {slug: `${slug}`},
  )

  const result = ArticleSchema.safeParse(article)

  if (result.success) {
    return result.data
  } else {
    // Sentry.captureMessage(`Unable to find Sanity Article with slug '${slug}'`)
    return null
  }
}
