import type {Event} from '@sentry/nextjs'

const KEPT_HEADERS = ['host', 'user-agent', 'content-type']

const withoutQuery = (address: string) => address.split(/[?#]/)[0]

/** Takes everything after `?` or `#` off each address or path in some text. */
const withoutQueries = (text: string) =>
  text.replace(/(\/[^\s/?#"'`<>]*)[?#][^\s"'`<>]*/g, '$1')

const cleanStrings = (value: unknown): unknown => {
  if (typeof value === 'string') return withoutQueries(value)
  if (Array.isArray(value)) return value.map(cleanStrings)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cleanStrings(item)]),
    )
  }
  return value
}

/**
 * Sentry's `beforeSend`. The error keeps its message, stack, release and
 * grouping. The request keeps only its method, its address without the query,
 * and a few plain headers: no cookies, no body, no sign-in headers.
 */
export function sendLessToSentry<E extends Event>(event: E): E {
  const {request, message, exception, breadcrumbs} = event
  const sent = {...event}

  if (message) sent.message = withoutQueries(message)

  if (exception?.values) {
    sent.exception = {
      ...exception,
      values: exception.values.map((item) =>
        item.value ? {...item, value: withoutQueries(item.value)} : item,
      ),
    }
  }

  // Sentry has already copied `data` to plain values by the time this runs.
  if (breadcrumbs) {
    sent.breadcrumbs = breadcrumbs.map((step) => ({
      ...step,
      ...(step.message && {message: withoutQueries(step.message)}),
      ...(step.data && {
        data: cleanStrings(step.data) as Record<string, unknown>,
      }),
    }))
  }

  if (request) {
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      const lower = name.toLowerCase()
      if (KEPT_HEADERS.includes(lower)) headers[name] = value
      if (lower === 'referer') headers[name] = withoutQuery(String(value))
    }
    sent.request = {
      ...(request.method && {method: request.method}),
      ...(request.url && {url: withoutQuery(request.url)}),
      headers,
    }
  }

  return sent
}
