import {isGated, type VideoUse, type VideoUseModule} from './video-uses'
import {type Viewer} from './viewer'

type PurchasedModules = {
  productId?: string | null
  modules?: ({_id?: string; slug?: unknown} | null)[] | null
}[]

const unique = <T>(items: T[]) => Array.from(new Set(items))

const list = (items: unknown[]) => unique(items).join(',') || 'none'

const isActive = ({status}: {status?: string}) =>
  status === 'Valid' || status === 'Restricted'

/**
 * Why a purchase doesn't open a module it includes, or null if it should. With
 * no module, why it doesn't count as a purchase at all.
 */
const getExcuse = (
  purchase: any,
  module: VideoUseModule | null,
  country: string,
): string | null => {
  if (!isActive(purchase)) {
    return ['Refunded', 'Disputed', 'Banned'].includes(purchase.status)
      ? purchase.status.toLowerCase()
      : 'inactive'
  }
  if (purchase.bulkCouponId) return 'unclaimed-seat'
  if (
    purchase.status === 'Restricted' &&
    (purchase.country !== country || module?.moduleType === 'bonus')
  ) {
    return 'region'
  }
  return null
}

/**
 * Say why someone who is signed in was refused a video, so that locking out a
 * buyer shows up in the logs. It names content and products, never the person.
 * It reads only what the check already loaded, and it never throws.
 */
export const logRefusal = ({
  viewer,
  videoId,
  uses,
  purchasedModules = [],
}: {
  viewer: Viewer
  videoId: string
  uses: VideoUse[]
  purchasedModules?: PurchasedModules
}) => {
  try {
    if (!viewer.user) return

    const modules = uses.flatMap((use) => use.modules.filter(isGated))
    const purchases = (viewer.user.purchases || []).filter(Boolean)
    const owned = purchases.filter(isActive)

    const listedBy = (productId: string) =>
      purchasedModules
        .filter((product) => product.productId === productId)
        .flatMap((product) => product.modules || [])
    // By slug too: a module that was replaced keeps its slug, not its id.
    const includes = (productId: string, module: VideoUseModule) =>
      listedBy(productId).some(
        (listed) =>
          listed &&
          ([module._id, ...module.sameSlugIds].includes(listed._id || '') ||
            (module.slug?.current && listed.slug === module.slug.current)),
      )

    const excuses = purchases.flatMap((purchase) =>
      (modules.length
        ? modules.filter((module) => includes(purchase.productId, module))
        : [null]
      ).map((module) => getExcuse(purchase, module, viewer.country)),
    )

    const getReason = () => {
      if (uses.length === 0) return 'used-by-nothing'
      if (excuses.includes(null)) return 'unexplained'
      if (excuses.length) return list(excuses)
      if (!owned.length) return 'no-purchase'
      return owned.some(({productId}) => listedBy(productId).length === 0)
        ? 'product-lists-no-modules'
        : 'not-in-their-products'
    }

    const who =
      modules.length && excuses.includes(null)
        ? 'owner of this module'
        : owned.length
        ? 'owner'
        : 'signed in'

    console.warn(
      `[canViewVideo] refused ${who}: video=${videoId} modules=${list(
        modules.map(({_id}) => _id),
      )} products=${list(
        owned.map(({productId}) => productId),
      )} reason=${getReason()}`,
    )
  } catch {
    // A log line is never worth failing the request for.
  }
}
