import groq from 'groq'
import {
  type VideoResource,
  VideoResourceSchema,
} from '../schemas/video-resource'
import {sanityClient} from '../utils/sanity-client'
import {isDraftId} from '../utils/draft-id'
import {withCourseDatabase} from './course-database'

const notFound = (id: string) =>
  new Error(`VideoResource not found with id: ${id}`)

/**
 * A video by id. The course database ignores letter case and accents in an
 * id, so use the `_id` this returns to decide anything about the video.
 */
export const getVideoResource = async (id: string): Promise<VideoResource> => {
  if (isDraftId(id)) throw notFound(id)

  if (process.env.COURSE_BUILDER_DATABASE_URL) {
    try {
      const [row] = await withCourseDatabase((execute) =>
        execute<{id: string; fields: any}>(
          `SELECT * FROM zEW_ContentResource 
         WHERE type = 'videoResource'
         AND id = ?
         AND deletedAt IS NULL`,
          [id],
        ),
      )

      if (row) {
        const fields =
          typeof row.fields === 'string'
            ? JSON.parse(row.fields)
            : row.fields || {}

        return VideoResourceSchema.parse({
          _id: row.id,
          muxPlaybackId: fields.muxPlaybackId || null,
          transcript:
            fields.transcript?.text || fields.castingwords?.transcript || null,
          poster: fields.poster || null,
          duration: fields.duration || null,
        })
      }
    } catch (error) {
      console.error('[getVideoResource] Error fetching from database:', error)
      // Fall through to Sanity
    }
  }

  const videoResource = await sanityClient.fetch(
    groq`*[_type in ['videoResource'] && _id == $id][0]{
      _id,
      "transcript": castingwords.transcript,
      "muxPlaybackId": muxAsset.muxPlaybackId,
      "duration": duration,
      poster,
    }`,
    {id},
  )

  if (!videoResource) {
    throw notFound(id)
  }

  return VideoResourceSchema.parse(videoResource)
}
