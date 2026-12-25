import {z} from 'zod'
import {publicProcedure, router} from '../trpc.server'
import {getVideoResource} from '../../lib/video-resources'
import {canViewVideo, withoutPlayback} from '../../lib/video-access'
import {getViewer} from '../../lib/viewer'
import {type ViewerVideoResource} from '../../schemas/video-resource'

export const videoResourceRouter = router({
  byId: publicProcedure
    .input(
      z.object({
        id: z.string(),
      }),
    )
    .query(async ({ctx, input}): Promise<ViewerVideoResource> => {
      // The answer depends on who asked, so no shared cache may keep it.
      ctx.res.setHeader('Cache-Control', 'private, no-store')

      const [videoResource, canView] = await Promise.all([
        getVideoResource(input.id),
        getViewer(ctx.req).then((viewer) => canViewVideo(viewer, input.id)),
      ])

      return canView ? videoResource : withoutPlayback(videoResource)
    }),
})
