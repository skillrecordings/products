import {type IncomingMessage} from 'http'
import {getToken} from 'next-auth/jwt'
import {
  hasSignedSubscriberCookie,
  subscriberCookieName,
} from '@skillrecordings/convertkit-sdk'
import {type User, UserSchema} from '../utils/ability'
import {getPurchasesLoader, type LoadPurchases} from './fresh-purchases'
import {getModuleProducts, getProducts} from './products'

export type ViewerRequest = IncomingMessage & {
  cookies: Partial<Record<string, string>>
}

export type Viewer = {
  user?: User
  subscribed: boolean
  country: string
  /** Without it, the purchases in `user` are taken as they are. */
  loadPurchases?: LoadPurchases
}

/**
 * Who is asking, read only from the request's session cookie, signed
 * subscriber cookie and country header. Never from query input.
 */
export const getViewer = async (req: ViewerRequest): Promise<Viewer> => {
  const country =
    (req.headers['x-vercel-ip-country'] as string) ||
    process.env.DEFAULT_COUNTRY ||
    'US'
  const parsedUser = UserSchema.safeParse(await getToken({req: req as any}))

  return {
    ...(parsedUser.success && {user: parsedUser.data}),
    subscribed: hasSignedSubscriberCookie(req.cookies[subscriberCookieName]),
    country,
    loadPurchases: getPurchasesLoader(req),
  }
}

/** The same person, for rules that don't depend on what they bought. */
export const withoutPurchases = (viewer: Viewer): Viewer => ({
  ...viewer,
  ...(viewer.user && {user: {...viewer.user, purchases: []}}),
})

/**
 * The same person with the purchases they have now. The session cookie holds
 * those of the last sign-in or refresh, so a refund, a move or a new purchase
 * may be missing. It still decides when the database doesn't answer.
 */
export const withFreshPurchases = async (viewer: Viewer): Promise<Viewer> => {
  const {user, loadPurchases} = viewer
  const purchases = user?.id && (await loadPurchases?.(user.id))
  return purchases ? {...viewer, user: {...user, purchases}} : viewer
}

/** The modules that come with each product this user has a purchase of. */
export const getPurchasedModules = async (user?: User): Promise<any[]> => {
  if (!user) return []

  const productIds = user.purchases?.map((purchase) => purchase.productId) || []
  const [products, moduleProducts] = await Promise.all([
    getProducts(productIds),
    getModuleProducts(productIds),
  ])
  return [...products, ...moduleProducts]
}
