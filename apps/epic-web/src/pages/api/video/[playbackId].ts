import {NextApiRequest, NextApiResponse} from 'next'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {getViewer} from '@skillrecordings/skill-lesson/lib/viewer'
import {ANY_DOCUMENT_QUERY} from '@skillrecordings/skill-lesson/utils/sanity-read-client'
import {getToken} from 'next-auth/jwt'
import {loadUserForToken} from 'lib/users'
import * as mysql from 'mysql2/promise'
import {isDraftId} from '@skillrecordings/skill-lesson/utils/draft-id'
import groq from 'groq'
import {z} from 'zod'

const access: mysql.ConnectionOptions = {
  uri: process.env.COURSE_BUILDER_DATABASE_URL,
}

// Mux API response schemas
const MuxPlaybackIdResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    policy: z.string(),
    object: z.object({
      id: z.string(),
      type: z.string(),
    }),
  }),
})

const MuxStaticRenditionFileSchema = z.object({
  name: z.string(),
  ext: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  bitrate: z.number().optional(),
  filesize: z.string().optional(), // Mux returns this as string
  type: z.string().optional(),
  status: z.string().optional(),
  resolution: z.string().optional(),
  resolution_tier: z.string().optional(),
  id: z.string().optional(),
})

const MuxAssetResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    status: z.string(),
    duration: z.number().optional(),
    static_renditions: z
      .object({
        files: z.array(MuxStaticRenditionFileSchema).optional(),
      })
      .optional(),
  }),
})

// Output schema
const DownloadSchema = z.object({
  quality: z.string(),
  url: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  bitrate: z.number().optional(),
  filesize: z.number().optional(),
})

const VideoResponseSchema = z.object({
  playbackId: z.string(),
  assetId: z.string(),
  status: z.string(),
  duration: z.number().optional(),
  downloads: z.array(DownloadSchema),
})

export type VideoResponse = z.infer<typeof VideoResponseSchema>

const MUX_AUTH = Buffer.from(
  `${process.env.MUX_TOKEN_ID}:${process.env.MUX_TOKEN_SECRET}`,
).toString('base64')

const COURSE_BUILDER_MUX_TOKEN_SECRET = Buffer.from(
  `${process.env.COURSE_BUILDER_MUX_TOKEN_ID}:${process.env.COURSE_BUILDER_MUX_TOKEN_SECRET}`,
).toString('base64')

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== 'GET') {
    return res.status(405).json({error: 'Method not allowed'})
  }

  res.setHeader('Cache-Control', 'private, no-store')

  const playbackId = req.query.playbackId as string

  if (!playbackId) {
    return res.status(400).json({error: 'playbackId is required'})
  }

  try {
    // 1. Validate playbackId exists in database or Sanity
    // The same recording can be stored in both, so collect every id.
    const videoResourceIds: string[] = []
    let sanityVideoResourceFound = false
    // Check database first if URL is configured
    if (process.env.COURSE_BUILDER_DATABASE_URL) {
      let connection: any = null
      try {
        connection = await mysql.createConnection(access)

        const [rows] = await connection.execute(
          'SELECT id FROM zEW_ContentResource WHERE type = ? AND deletedAt IS NULL AND JSON_EXTRACT(fields, "$.muxPlaybackId") = ?',
          ['videoResource', playbackId],
        )
        videoResourceIds.push(...(rows as {id: string}[]).map(({id}) => id))

        await connection.end()
        connection = null
      } catch (error) {
        console.error('[video API] Error checking database:', error)
        // Fall through to Sanity
      } finally {
        if (connection) await connection.end()
      }
    }

    const {hasContent, sanityIds} = await sanityClient.fetch<{
      hasContent: boolean
      sanityIds: string[]
    }>(
      groq`{
        "hasContent": ${ANY_DOCUMENT_QUERY} > 0,
        "sanityIds": *[_type == "videoResource" && muxAsset.muxPlaybackId == $playbackId]._id
      }`,
      {playbackId},
    )
    // A client that may not read a dataset gets empty lists, not an error.
    if (!hasContent) throw new Error('Sanity returned no content at all')
    // The database says which Mux account to ask, when it has the video.
    if (videoResourceIds.length === 0 && sanityIds.length > 0) {
      sanityVideoResourceFound = true
    }
    videoResourceIds.push(...sanityIds.filter((id) => !isDraftId(id)))

    if (videoResourceIds.length === 0) {
      return res.status(404).json({error: 'Video not found'})
    }

    // A playback id alone doesn't earn a download address.
    const deviceToken = req.headers.authorization?.split(' ')[1]
    const user = await loadUserForToken({
      token: await getToken({req}),
      deviceToken,
    })
    const viewer = {
      ...(await getViewer(req)),
      // Read a moment ago, so there is nothing to look up again.
      ...(user && {user, loadPurchases: undefined}),
    }
    const checks = await Promise.all(
      videoResourceIds.map((_id) =>
        canViewVideo(viewer, {_id, muxPlaybackId: playbackId}),
      ),
    )
    if (!checks.some(Boolean)) {
      return res
        .status(user ? 403 : 401)
        .json({error: 'You do not have access to this video'})
    }

    // 2. Fetch from Mux: playback-ids endpoint
    const playbackRes = await fetch(
      `https://api.mux.com/video/v1/playback-ids/${playbackId}`,
      {
        headers: {
          Authorization: `Basic ${
            sanityVideoResourceFound
              ? MUX_AUTH
              : COURSE_BUILDER_MUX_TOKEN_SECRET
          }`,
        },
      },
    )

    if (!playbackRes.ok) {
      const errorText = await playbackRes.text()
      console.error('Mux playback-ids API error:', errorText)
      return res.status(500).json({error: 'Failed to fetch from Mux API'})
    }

    const playbackJson = await playbackRes.json()
    const playbackData = MuxPlaybackIdResponseSchema.parse(playbackJson)

    // 3. Fetch from Mux: assets endpoint using object.id
    const assetId = playbackData.data.object.id
    const assetRes = await fetch(
      `https://api.mux.com/video/v1/assets/${assetId}`,
      {
        headers: {
          Authorization: `Basic ${
            sanityVideoResourceFound
              ? MUX_AUTH
              : COURSE_BUILDER_MUX_TOKEN_SECRET
          }`,
        },
      },
    )

    if (!assetRes.ok) {
      const errorText = await assetRes.text()
      console.error('Mux assets API error:', errorText)
      return res.status(500).json({error: 'Failed to fetch asset from Mux API'})
    }

    const assetJson = await assetRes.json()
    const assetData = MuxAssetResponseSchema.parse(assetJson)

    // 4. Build download URLs from static renditions
    const staticFiles = assetData.data.static_renditions?.files || []
    const downloads = staticFiles
      .filter((f) => f.ext === 'mp4')
      .map((f) => ({
        quality: f.name.replace('.mp4', ''), // e.g. "highest", "high", "medium", "low"
        url: `https://stream.mux.com/${playbackId}/${f.name}`,
        width: f.width,
        height: f.height,
        bitrate: f.bitrate,
        filesize: f.filesize ? parseInt(f.filesize, 10) : undefined,
      }))

    // 5. Return formatted response
    const response: VideoResponse = {
      playbackId,
      assetId,
      status: assetData.data.status,
      duration: assetData.data.duration,
      downloads,
    }

    return res.status(200).json(response)
  } catch (error) {
    console.error('Error in video API:', error)
    if (error instanceof z.ZodError) {
      console.error('Zod validation error:', error.errors)
      return res.status(500).json({error: 'Invalid response from Mux API'})
    }
    return res.status(500).json({error: 'Internal server error'})
  }
}
