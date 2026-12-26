const names = new Map([
  ['discord', 'Discord'],
  ['github', 'GitHub'],
])

/** Why a first sign-in with Discord or GitHub stopped, for the login page. */
export const getSignInError = (query: {
  error?: string | string[]
  provider?: string | string[]
}): string | null => {
  const name = names.get(String(query.provider))
  const theirs = name ? `Your ${name} account` : 'Your account'

  switch (query.error) {
    case 'OAuthNoEmail':
      return `${theirs} has no email address. Sign in with your email here.`
    case 'OAuthEmailNotVerified':
      return `${theirs}'s email address isn't verified. Sign in with your email here${
        name ? `, then connect ${name}` : ''
      }.`
    case 'OAuthEmailNotChecked':
      return `We couldn't check the email address of ${
        name ? `your ${name} account` : 'your account'
      }. Try again, or sign in with your email here.`
    default:
      return null
  }
}
