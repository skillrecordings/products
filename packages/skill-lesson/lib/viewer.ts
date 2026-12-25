import {type IncomingMessage} from 'http'
import {getToken} from 'next-auth/jwt'
import {
  hasSignedSubscriberCookie,
  subscriberCookieName,
} from '@skillrecordings/convertkit-sdk'
import {type User, UserSchema} from '../utils/ability'
import {getModuleProducts, getProducts} from './products'

export type ViewerRequest = IncomingMessage & {
  cookies: Partial<Record<string, string>>
}

export type Viewer = {
  user?: User
  subscribed: boolean
  country: string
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
  }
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
