import type {NextAuthOptions} from 'next-auth'

const errorNames = new Set([
  'Error',
  'TypeError',
  'OAuthCallbackError',
  'UnknownError',
  'GetUserByAccountError',
  'GetUserByEmailError',
  'CreateUserError',
  'LinkAccountError',
  'PrismaClientKnownRequestError',
  'PrismaClientUnknownRequestError',
  'PrismaClientInitializationError',
  'PrismaClientValidationError',
])

export const authErrorLogger: NonNullable<NextAuthOptions['logger']> = {
  error(code, metadata) {
    const error = metadata instanceof Error ? metadata : metadata?.error
    console.error('[next-auth][error]', {
      code,
      name:
        error?.name && errorNames.has(error.name) ? error.name : 'UnknownError',
    })
  },
}
