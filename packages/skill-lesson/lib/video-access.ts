import {getCurrentAbility} from '../utils/ability'
import {
  type VideoResource,
  type ViewerVideoResource,
} from '../schemas/video-resource'
import {getVideoResource} from './video-resources'
import {
  getPurchasedModules,
  getViewer,
  withFreshPurchases,
  withoutPurchases,
  type Viewer,
  type ViewerRequest,
} from './viewer'
import {isDraftId} from '../utils/draft-id'
import {logRefusal} from './log-refusal'
import {
  getLessonUses,
  getVideoUses,
  isGated,
  type Video,
  type VideoUse,
  type VideoUseModule,
  type VideoUses,
} from './video-uses'

const isPublished = (state?: string | null) =>
  !state || state === 'published' || state === 'list-only'

const isPaid = (module: VideoUseModule) =>
  isGated(module) && module.moduleType !== 'tutorial'

const isBehindModule = (use: VideoUse) => use.modules.some(isGated)

const isTipOrTalk = ({lesson}: VideoUse) =>
  lesson._type === 'tip' || lesson._type === 'talk'

const isPublishedTipOrTalk = (use: VideoUse) =>
  isTipOrTalk(use) && isPublished(use.lesson.state)

const isOnlyPrivate = (uses: VideoUse[]) =>
  uses.length > 0 && uses.every((use) => use.isPrivate)

/**
 * Shown by lessons that no module lists, and by nothing else that is out. An
 * unpublished tip opens its own video, but not one of these.
 */
const isOnlyStray = (uses: VideoUse[]) =>
  uses.some((use) => use.isStray) &&
  uses.every(
    (use) =>
      use.isStray ||
      use.isPrivate ||
      (isTipOrTalk(use) && !isPublishedTipOrTalk(use)),
  )

/** Whether they have a purchase they can use themselves, in this country. */
const hasActivePurchase = ({user, country}: Viewer) =>
  Boolean(
    user?.purchases?.some(
      (purchase) =>
        purchase?.bulkCouponId === null &&
        (purchase.status === 'Valid' ||
          (purchase.status === 'Restricted' && purchase.country === country)),
    ),
  )

const areUnusedVideosForStaff = () =>
  process.env.NEXT_PUBLIC_UNUSED_VIDEOS_FOR_STAFF === 'true'

/**
 * May this viewer watch a video with these uses? Yes if any one use is
 * something they may see, or if no use puts it behind a module at all. A
 * video that only stray lessons show is for staff and for anyone with a
 * purchase: it may have left a course they bought. One that nothing shows is
 * for staff on a site that says so, and open on the others. One that only
 * private tips and articles show is for staff.
 *
 * Another copy's use can let someone in, and can close a video that no page
 * shows. It never closes one that is shown openly.
 *
 * With `complete` false some uses are missing. A no may be wrong, and so may a
 * yes that isn't from a purchase, a role or the lesson's own rules.
 */
export const canViewVideoUses = (
  uses: VideoUse[],
  viewer: Viewer & {purchasedModules?: any[]},
  complete = true,
): boolean => {
  const can = (input: {module?: any; lesson?: any; isSolution?: boolean}) =>
    getCurrentAbility({...viewer, ...input}).can('view', 'Content')

  if (uses.length === 0) return !areUnusedVideosForStaff() || can({})

  const ownUses = uses.filter((use) => !use.isCopy)
  const isShownOpenly =
    complete &&
    !ownUses.some(isBehindModule) &&
    ownUses.some((use) => !use.isStray && !use.isPrivate && !isTipOrTalk(use))
  if (isShownOpenly) return true

  const gatedModules = uses.flatMap((use) => use.modules.filter(isGated))
  if (gatedModules.length === 0) {
    if (isOnlyPrivate(uses)) return can({})
    return !isOnlyStray(uses) || can({}) || hasActivePurchase(viewer)
  }

  // A draft tutorial, or a draft with a free first lesson, must not open a
  // video that a published module sells, or may sell where we couldn't look.
  const mayBeSold =
    !complete || gatedModules.some((m) => isPaid(m) && isPublished(m.state))

  /** Access that comes from a purchase or a role, never from a free rule. */
  const canByPurchase = (_id: string, moduleType: string | null) =>
    can({
      module: {
        _id,
        moduleType: moduleType === 'tutorial' ? 'workshop' : moduleType,
      },
    })

  return uses.some((use) => {
    const {lesson, isSolution, solutionVisibility, modules} = use
    if (isTipOrTalk(use)) {
      return can({lesson: isPublished(lesson.state) ? lesson : undefined})
    }

    return modules.filter(isGated).some((module) => {
      const hasPurchase = [module._id, ...module.sameSlugIds].some((id) =>
        canByPurchase(id, module.moduleType),
      )
      if (hasPurchase) return true
      if (mayBeSold && !isPublished(module.state)) return false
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
 * Decide from the stored video and the viewer alone. A lesson, module or
 * solution value sent by a caller is never part of the answer.
 *
 * Throws when the content can't be read: a failed lookup is something to
 * retry, not a reason to tell a buyer they have no access.
 */
export const canViewVideo = async (
  viewer: Viewer,
  video: Video,
): Promise<boolean> => {
  if (isDraftId(video._id)) return false

  return await canViewUses(viewer, video._id, await getVideoUses(video))
}

/**
 * The same for the text of a lesson, or of its solution. The text belongs to
 * that lesson, so what else shows its video doesn't count. Pass the id of a
 * lesson that was loaded.
 */
export const canViewLesson = async (
  viewer: Viewer,
  {id, isSolution = false}: {id: string; isSolution?: boolean},
): Promise<boolean> => {
  if (isDraftId(id)) return false

  const {uses: all, complete} = await getLessonUses(id)
  const uses = all.filter((use) => use.isSolution === isSolution)
  if (uses.length === 0) {
    throw new Error('Unable to check access')
  }
  // Nothing leads to it, and it isn't out.
  const isUnlistedDraft = uses.every(
    ({modules, isStray, lesson}) =>
      modules.length === 0 && !isStray && !isPublished(lesson.state),
  )
  if (isUnlistedDraft) return false

  return await canViewUses(viewer, `lesson:${id}`, {uses, complete})
}

/** `name` says what this is about in the logs. */
const canViewUses = async (
  asker: Viewer,
  name: string,
  {uses, complete}: VideoUses,
): Promise<boolean> => {
  const hasGate = uses.some(isBehindModule)
  const isTip = uses.some(isPublishedTipOrTalk)
  if (!complete && !hasGate && !isTip) {
    throw new Error('Unable to check access')
  }

  // Most views are free, or an admin's. Look up purchases only when they matter.
  const isFree = canViewVideoUses(uses, withoutPurchases(asker), complete)
  const viewer = isFree ? asker : await withFreshPurchases(asker)

  if (isOnlyStray(uses)) {
    const canView = canViewVideoUses(uses, viewer)
    if (!canView) {
      console.warn(
        `[canViewVideo] locked: ${name} is only in lessons with no module`,
      )
      logRefusal({viewer, videoId: name, uses})
    }
    return canView
  }
  if (uses.length === 0) {
    const canView = canViewVideoUses(uses, viewer)
    if (!canView) {
      console.warn(`[canViewVideo] locked: ${name} is used by nothing`)
      logRefusal({viewer, videoId: name, uses})
    } else if (!areUnusedVideosForStaff()) {
      console.warn(`[canViewVideo] open: ${name} is used by nothing`)
    }
    return canView
  }
  if (
    !isTip &&
    !isOnlyPrivate(uses) &&
    uses.every((use) => use.modules.length === 0)
  ) {
    console.warn(`[canViewVideo] open: ${name} is in a lesson with no module`)
  }

  if (isFree) return true

  let purchasedModules: any[] = []
  if (viewer.user?.purchases?.length) {
    purchasedModules = await getPurchasedModules(viewer.user)
    if (canViewVideoUses(uses, {...viewer, purchasedModules}, complete)) {
      return true
    }
  }

  if (!complete) throw new Error('Unable to check access')
  logRefusal({viewer, videoId: name, uses, purchasedModules})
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
    const video = await getVideoResource(id)
    return (await canViewVideo(await getViewer(req), video)) ? video : null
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
