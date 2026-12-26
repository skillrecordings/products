import {getServerSideProps} from '@/pages/login'

jest.mock('@/components/app/layout', () => () => null)
jest.mock('@/pages/api/auth/[...nextauth]', () => ({nextAuthOptions: {}}))
jest.mock('@skillrecordings/skill-lesson/templates/login', () => () => null)
jest.mock('@skillrecordings/skill-lesson/lib/login-page-props', () => ({
  getLoginPageProps: async () => ({csrfToken: 'test-csrf', providers: null}),
}))

async function getLoginErrorToast(error) {
  const {props} = await getServerSideProps({query: {error}})
  return props.authErrorToast
}

it.each(['Callback', 'OAuthCallback', 'OAuthSignin'])(
  'makes the %s failure visible with a support code',
  async (code) => {
    await expect(getLoginErrorToast(code)).resolves.toEqual(
      expect.stringContaining(`code: ${code}`),
    )
  },
)

it.each([
  undefined,
  'Verification',
  'OAuthAccountNotLinked',
  'OAuthNoEmail',
  'OAuthEmailNotVerified',
  'OAuthEmailNotChecked',
])('does not duplicate existing login feedback for %s', async (code) => {
  await expect(getLoginErrorToast(code)).resolves.toBeNull()
})

it('uses a safe code rather than reflecting arbitrary query text', async () => {
  const untrusted = 'test-user@example.test'
  const feedback = await getLoginErrorToast(untrusted)
  expect(feedback).toEqual(expect.stringContaining('code: Unknown'))
  expect(feedback).not.toContain(untrusted)
})
