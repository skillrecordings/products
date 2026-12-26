import React from 'react'
import Image from 'next/image'
import Layout from '@/components/app/layout'
import type {GetServerSideProps} from 'next'
import toast from 'react-hot-toast'
import {getLoginPageProps} from '@skillrecordings/skill-lesson/lib/login-page-props'
import {getSignInError} from '@skillrecordings/skill-lesson/utils/sign-in-error'
import {nextAuthOptions} from './api/auth/[...nextauth]'
import LoginTemplate, {
  type LoginTemplateProps,
} from '@skillrecordings/skill-lesson/templates/login'

type LoginPageProps = LoginTemplateProps & {authErrorToast: string | null}

const signInErrorCodes = new Set([
  'Signin',
  'OAuthSignin',
  'OAuthCallback',
  'OAuthCreateAccount',
  'EmailCreateAccount',
  'Callback',
  'EmailSignin',
  'CredentialsSignin',
  'SessionRequired',
  'AccessDenied',
  'Configuration',
])

function getLoginErrorToast(error: string | string[] | undefined) {
  if (
    !error ||
    error === 'Verification' ||
    error === 'OAuthAccountNotLinked' ||
    getSignInError({error})
  ) {
    return null
  }
  const code =
    typeof error === 'string' && signInErrorCodes.has(error) ? error : 'Unknown'
  return `We couldn't complete sign-in. Try again, or contact support with code: ${code}`
}

export const getServerSideProps: GetServerSideProps<LoginPageProps> = async (
  context,
) => ({
  props: {
    ...(await getLoginPageProps(context, nextAuthOptions)),
    authErrorToast: getLoginErrorToast(context.query.error),
  },
})

const LoginPage: React.FC<LoginPageProps> = ({
  csrfToken,
  providers,
  authErrorToast,
}) => {
  React.useEffect(() => {
    if (!authErrorToast) return
    const id = toast.error(authErrorToast, {
      id: 'epic-react-auth-error',
      duration: 15000,
    })
    return () => toast.dismiss(id)
  }, [authErrorToast])

  return (
    <Layout
      meta={{title: `Log in to ${process.env.NEXT_PUBLIC_SITE_TITLE}`}}
      className="relative"
    >
      <Image
        src="/assets/ring-planet-pattern@2x.jpg"
        alt="a lost cosmonaut"
        fill
        className="relative z-[-1] object-cover"
      />
      <div className="absolute inset-0 mx-auto flex w-full max-w-full flex-col justify-center">
        <div className="container">
          <LoginTemplate
            csrfToken={csrfToken}
            providers={providers}
            title="Sign into your account"
          />
        </div>
      </div>
    </Layout>
  )
}

export default LoginPage
