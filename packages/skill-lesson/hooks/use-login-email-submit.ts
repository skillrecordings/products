import {useRef, useState, type FormEvent} from 'react'
import {getCsrfToken} from 'next-auth/react'
import toast from 'react-hot-toast'

export function useLoginEmailSubmit(onReadyToSubmit?: () => void) {
  const inFlight = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const form = event.currentTarget
    inFlight.current = true
    setSubmitting(true)
    try {
      // Session requests can update the cookie after SSR. Pair the POST with
      // the cookie returned by a fresh same-origin GET, not a cached token.
      const csrfToken = await getCsrfToken()
      if (!form.isConnected) return
      const input = form.elements.namedItem('csrfToken')
      if (!csrfToken || !(input instanceof HTMLInputElement)) {
        toast.error('Could not prepare sign-in. Try again.')
        return
      }
      input.value = csrfToken
      onReadyToSubmit?.()
      HTMLFormElement.prototype.submit.call(form)
    } catch {
      if (form.isConnected) toast.error('Could not prepare sign-in. Try again.')
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return {onSubmit, submitting}
}
