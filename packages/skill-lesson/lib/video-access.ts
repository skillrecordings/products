import {getCurrentAbility} from '../utils/ability'
import {
  type VideoResource,
  type ViewerVideoResource,
} from '../schemas/video-resource'
import {getVideoResource} from './video-resources'
import {
  getPurchasedModules,
  getViewer,
  type Viewer,
  type ViewerRequest,
} from './viewer'
import {getVideoUses, type VideoUse, type VideoUseModule} from './video-uses'

/** Module types whose lessons are free reading, not something you buy. */
const OPEN_MODULE_TYPES = ['book', 'chapter']

const isPublished = (state?: string | null) =>
  !state || state === 'published' || state === 'list-only'

const isGated = (module: VideoUseModule) =>
  !OPEN_MODULE_TYPES.includes(module.moduleType || '')

const isPaid = (module: VideoUseModule) =>
  isGated(module) && module.moduleType !== 'tutorial'

/**
 * May this viewer watch a video with these uses? Yes if any one use is
 * something they may see, or if no use puts it behind a module at all.
 */
export const canViewVideoUses = (
  uses: VideoUse[],
  viewer: Viewer & {purchasedModules?: any[]},
): boolean => {
  const gatedModules = uses.flatMap((use) => use.modules.filter(isGated))
  if (gatedModules.length === 0) return true

  // A draft tutorial, or a draft with a free first lesson, must not open a
  // video that a published module sells.
  const isSold = gatedModules.some((m) => isPaid(m) && isPublished(m.state))

  const can = (input: {module?: any; lesson?: any; isSolution?: boolean}) =>
    getCurrentAbility({...viewer, ...input}).can('view', 'Content')

  /** Access that comes from a purchase or a role, never from a free rule. */
  const canByPurchase = (_id: string, moduleType: string | null) =>
    can({
      module: {
        _id,
        moduleType: moduleType === 'tutorial' ? 'workshop' : moduleType,
      },
    })

  return uses.some(({lesson, isSolution, solutionVisibility, modules}) => {
    if (lesson._type === 'tip' || lesson._type === 'talk') {
      return can({lesson: isPublished(lesson.state) ? lesson : undefined})
    }

    return modules.filter(isGated).some((module) => {
      const hasPurchase = [module._id, ...module.sameSlugIds].some((id) =>
        canByPurchase(id, module.moduleType),
      )
      if (hasPurchase) return true
      if (isSold && !isPublished(module.state)) return false
      if (can({module, lesson, isSolution})) return true

      return (
        isSolution &&
        can({
          module,
          lesson: {_type: 'solution', visibility: solutionVisibility},
          isSolution,
        })
      )
    })
  })
}

/**
 * Decide from the video's id and the viewer alone. A lesson, module or
 * solution value sent by a caller is never part of the answer. Pass every id
 * when one recording is stored more than once.
 *
 * Throws when the content can't be read: a failed lookup is something to
 * retry, not a reason to tell a buyer they have no access.
 */
export const canViewVideo = async (
  viewer: Viewer,
  ...ids: string[]
): Promise<boolean> => {
  const lookups = await Promise.all(ids.map(getVideoUses))
  const uses = lookups.flatMap((lookup) => lookup.uses)
  const complete = lookups.every((lookup) => lookup.complete)

  const hasGate = uses.some((use) => use.modules.some(isGated))
  const isTipOrTalk = uses.some(
    ({lesson}) =>
      ['tip', 'talk'].includes(lesson._type) && isPublished(lesson.state),
  )
  if (!complete && !hasGate && !isTipOrTalk) {
    throw new Error('Unable to check access to this video')
  }
  const isInNoModule =
    uses.length > 0 && uses.every((use) => use.modules.length === 0)
  if (isInNoModule && !isTipOrTalk) {
    console.warn(
      `[canViewVideo] open: ${ids.join(', ')} is in a lesson with no module`,
    )
  }

  // Most views are free, or an admin's. Load products only when they matter.
  if (canViewVideoUses(uses, viewer)) return true

  if (viewer.user?.purchases?.length) {
    const purchasedModules = await getPurchasedModules(viewer.user)
    if (canViewVideoUses(uses, {...viewer, purchasedModules})) return true
  }

  if (!complete) throw new Error('Unable to check access to this video')
  return false
}

/**
 * The video for a server-rendered page, or null when this viewer may not
 * watch it. A failed lookup is null too: the page loads and its player asks
 * again, instead of the whole page erroring.
 */
export const getVideoForViewer = async (
  req: ViewerRequest,
  id: string,
): Promise<VideoResource | null> => {
  try {
    const canView = await canViewVideo(await getViewer(req), id)
    return canView ? await getVideoResource(id) : null
  } catch (error) {
    console.error('[getVideoForViewer] failed:', error)
    return null
  }
}

/** For a page that shows the video alone and never prints what it says. */
export const withoutTranscripts = <T>(lesson: T): T => {
  if (!lesson || typeof lesson !== 'object') return lesson

  const copy = {...lesson} as Record<string, unknown>
  for (const key of ['transcript', 'legacyTranscript']) {
    if (key in copy) copy[key] = null
  }
  if (copy.solution) copy.solution = withoutTranscripts(copy.solution)
  return copy as T
}

/** What a viewer without access gets: the same shape, nothing to play. */
export const withoutPlayback = (video: VideoResource): ViewerVideoResource => {
  const {muxPlaybackId, poster} = video
  const posterNamesVideo =
    poster &&
    (poster.includes('mux.com') ||
      (muxPlaybackId && poster.includes(muxPlaybackId)))

  return {
    ...video,
    muxPlaybackId: null,
    transcript: null,
    poster: posterNamesVideo ? null : poster,
  }
}
