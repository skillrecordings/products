import {getSignInError} from './sign-in-error'

it.each([
  [
    'OAuthNoEmail',
    'discord',
    'Your Discord account has no email address. Sign in with your email here.',
  ],
  [
    'OAuthEmailNotVerified',
    'discord',
    "Your Discord account's email address isn't verified. Sign in with your email here, then connect Discord.",
  ],
  [
    'OAuthEmailNotVerified',
    'github',
    "Your GitHub account's email address isn't verified. Sign in with your email here, then connect GitHub.",
  ],
  [
    'OAuthEmailNotVerified',
    undefined,
    "Your account's email address isn't verified. Sign in with your email here.",
  ],
  [
    'OAuthEmailNotChecked',
    'github',
    "We couldn't check the email address of your GitHub account. Try again, or sign in with your email here.",
  ],
])('says what to do after %s with %s', (error, provider, sentence) => {
  expect(getSignInError({error, provider})).toBe(sentence)
})

it('repeats nothing from the address', () => {
  expect(getSignInError({error: 'OAuthNoEmail', provider: '<b>'})).toBe(
    'Your account has no email address. Sign in with your email here.',
  )
  for (const error of [undefined, '<b>', 'Verification', ['a', 'b']]) {
    expect(getSignInError({error, provider: 'discord'})).toBeNull()
  }
})
