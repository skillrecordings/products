import {type IncomingMessage} from 'http'
import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import {isStaff, type User, UserSchema} from '../utils/ability'
import {readInTime} from './fresh-purchases'

const readRole = async (id: string): Promise<string | undefined> => {
  const user = await readInTime(
    async () =>
      await prisma.user.findUnique({where: {id}, select: {roles: true}}),
    '[signedInUser] staff role not read, refused',
  )
  return user?.roles
}

const readUser = async (req: IncomingMessage): Promise<User | undefined> => {
  const parsed = UserSchema.safeParse(await getToken({req: req as any}))
  if (!parsed.success) return undefined

  const user = parsed.data
  if (!isStaff(user)) return user

  const role = user.id && (await readRole(user.id))
  return {...user, role: role || undefined, roles: undefined}
}

const users = new WeakMap<IncomingMessage, ReturnType<typeof readUser>>()

/**
 * The person signed in, from their session cookie, or undefined. The staff
 * role comes from the database, once for each request, and only for someone
 * whose cookie has one. They have none when the database doesn't answer.
 */
export const getSignedInUser = (
  req: IncomingMessage,
): ReturnType<typeof readUser> => {
  const user = users.get(req) || readUser(req)
  users.set(req, user)
  return user
}
