import {useEffect, useState} from 'react'
import {getCsrfToken} from 'next-auth/react'

export function useLoginCsrfToken(initialToken?: string) {
  const [browserToken, setBrowserToken] = useState<string>()

  useEffect(() => {
    if (initialToken) return

    // In the browser NextAuth uses a relative URL, so the browser stores
    // the matching CSRF cookie on the deployment that serves the form.
    let mounted = true
    void getCsrfToken().then((token) => {
      if (mounted) setBrowserToken(token)
    })
    return () => {
      mounted = false
    }
  }, [initialToken])

  return initialToken || browserToken
}
