import React, {useEffect, useState} from 'react'

export function LoginEmailForm({
  csrfToken,
  ...formProps
}: React.ComponentPropsWithoutRef<'form'> & {csrfToken?: string | null}) {
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])

  if (csrfToken || hydrated) return <form {...formProps} />

  return (
    <p>
      Sign-in couldn’t load. <a href="/login">Refresh the page</a> to try again.
    </p>
  )
}
