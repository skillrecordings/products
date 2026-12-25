import {publicProcedure, router} from '@skillrecordings/skill-lesson'
import {z} from 'zod'
import {NextApiRequest} from 'next'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import groq from 'groq'

export const searchRouter = router({
  resultsForQuery: publicProcedure
    .input(
      z.object({
        query: z.string(),
        resourceType: z.string().optional(),
        numResults: z.number().default(20),
      }),
    )
    .query(async ({ctx, input}) => {
      const {resourceType} = input
      const results = await sanityClient.fetch(
        groq`*[_type in $types && state == "published" && moduleType != 'chapter' && moduleType != 'book']
    | score(
      title match $searchQuery 
      || _type match "module"
      || description match $searchQuery
      || pt::text(body) match $searchQuery
      || body match $searchQuery
      || boost(body match $searchQuery + "*", 0.5)
      || boost(pt::text(body) match $searchQuery + "*", 0.5)
      || boost(pt::text(transcript) match $searchQuery, 0.5)

    )
    | order(_score desc)
    {
      description,
      _score,
      _id,
      title,
      slug,
      _type,
      moduleType,
      "section": *[_type in ['section'] && references(^._id)][0]{
        _id,
        "slug": slug.current,
        title
      }
    } | {
      ...,
      "module": *[_type in ['module'] && references(^.section._id)][0] {
        _id,
        slug,
        title,
        moduleType
      }
    } | {
      ...,
      "chapter": *[_type == 'module' && moduleType == 'chapter' && references(^._id)][0] { 
        _id,
        title,
        slug
      }
    } | {
      ...,
      "book": *[_type == 'module' && moduleType == 'book' && references(^.chapter._id)][0] {
        _id,
        title,
        slug
      } 
    }
    [_score > 0][0..${input.numResults}]`,
        {
          searchQuery: input.query,
          types: resourceType
            ? [resourceType]
            : [
                'article',
                'tip',
                'module',
                'exercise',
                'explainer',
                'chapterResource',
              ],
        },
      )

      return results
    }),
})
