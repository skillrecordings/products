import isEmpty from 'lodash/isEmpty'
import find from 'lodash/find'
import fetch, {type RequestInit, type Response} from 'node-fetch'
import {format} from 'date-fns'
import first from 'lodash/first'
import {z} from 'zod'
import {isNull, omitBy} from 'lodash'

const convertkitBaseUrl =
  process.env.CONVERTKIT_BASE_URL || 'https://api.convertkit.com/v3/'

const hour = 3600000
export const oneYear = 365 * 24 * hour

export function formatDate(date: Date) {
  return format(date, 'yyyy-MM-dd HH:mm:ss z')
}

/** What a log may say about a failed Kit call. The message can hold the whole address. */
const errorFacts = (error: any) => ({
  name: error?.name,
  code: error?.code ?? error?.type,
})

/**
 * Asks Kit. The reads carry the secret or an email in the address, and
 * node-fetch names the address in its errors. The caller gets an error without
 * it, because a caller may log the error or hand it to a job runner.
 */
async function readKit<T>(
  url: string,
  read: (res: Response) => Promise<T>,
  init?: RequestInit,
): Promise<T> {
  let status: number | undefined
  try {
    const res = await fetch(url, init)
    status = res.status
    return await read(res)
  } catch (e) {
    const {name, code} = errorFacts(e)
    const facts = [code ?? name, status && `status ${status}`].filter(Boolean)
    throw Object.assign(new Error(`Kit request failed: ${facts.join(', ')}`), {
      name,
      code,
      status,
    })
  }
}

/** Kit turned down this one person. Anything else is Kit's trouble or ours. */
const isRefusal = (status: number) => status === 400 || status === 422

const TagSubscriberResponseSchema = z.object({
  subscription: z.object({
    subscriber: z.object({
      id: z.coerce.string(),
      fields: z.record(z.string().nullable()).optional(),
    }),
  }),
})

export async function updateSubscriber(subscriber: {
  id: number
  email?: string
  first_name?: string
  fields: Record<string, string>
}) {
  const {first_name, email, fields} = subscriber
  return await fetch(`${convertkitBaseUrl}/subscribers/${subscriber.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      api_secret: process.env.CONVERTKIT_API_SECRET,
      first_name,
      email,
      fields,
    }),
  })
    .then((response) => response.json())
    .then(({subscriber}) => subscriber)
}

export async function subscribeToEndpoint(
  endPoint: string,
  params: Record<string, any>,
) {
  return await fetch(`${convertkitBaseUrl}${endPoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      ...params,
      api_key:
        process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN ||
        process.env.CONVERTKIT_PUBLIC_TOKEN,
    }),
  })
    .then((res) => {
      if (!res.ok) throw new Error('Kit subscribe request failed')
      return res.json()
    })
    .then(({subscription}: {subscription: {subscriber: {id: number}}}) => {
      return subscription.subscriber
    })
}

/**
 * Undefined when Kit refuses this one person, such as for a bad address. Throws
 * when Kit is down or our key or tag is wrong, so the caller can try again.
 */
export async function tagSubscriber(email: string, tagId: string) {
  const {status, body} = await readKit(
    `${convertkitBaseUrl}/tags/${tagId}/subscribe`,
    async (res) => ({
      status: res.status,
      body: res.ok ? await res.json() : undefined,
    }),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        email,
        api_key:
          process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN ||
          process.env.CONVERTKIT_PUBLIC_TOKEN,
      }),
    },
  )
  if (isRefusal(status)) {
    console.warn('Kit refused to tag a subscriber', {status})
    return undefined
  }
  const result = TagSubscriberResponseSchema.safeParse(body)
  if (!result.success) {
    throw Object.assign(new Error(`Kit did not tag: status ${status}`), {
      status,
    })
  }
  return result.data.subscription.subscriber
}

/**
 * The person with exactly this address, and whether they have the tag.
 * Undefined when Kit doesn't know them. Throws when Kit can't say, because the
 * caller would tag them again.
 */
export async function findSubscriberWithTag(email: string, tagId: string) {
  const address = email.trim()
  const read = async (res: Response) => {
    if (!res.ok) throw new Error('Kit refused the read')
    return res.json()
  }
  const {subscribers} = await readKit(
    `${convertkitBaseUrl}/subscribers?${new URLSearchParams({
      email_address: address,
      api_secret: process.env.CONVERTKIT_API_SECRET ?? '',
    })}`,
    read,
  )
  const subscriber = (
    subscribers as {id: number; email_address?: string}[]
  ).find(
    ({email_address}) =>
      email_address?.trim().toLowerCase() === address.toLowerCase(),
  )
  if (!subscriber) return undefined

  const {tags} = await readKit(
    `${convertkitBaseUrl}/subscribers/${subscriber.id}/tags?api_key=${
      process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN ||
      process.env.CONVERTKIT_PUBLIC_TOKEN
    }`,
    read,
  )
  const hasTag = (tags as {id: number}[]).some(
    ({id}) => String(id) === String(tagId),
  )
  return {subscriber: {id: subscriber.id}, hasTag}
}

type FieldsOwner = {
  id: string | number
  fields?: Record<string, string | null>
}

async function putFields<T>(
  subscriber: FieldsOwner,
  fields: Record<string, string>,
  read: (res: Response) => Promise<T>,
) {
  console.log('setConvertkitSubscriberFields', subscriber?.id)
  for (const field in fields) {
    await createConvertkitCustomField(field, subscriber)
  }
  return await readKit(
    `${convertkitBaseUrl}/subscribers/${subscriber.id}`,
    read,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        api_secret: process.env.CONVERTKIT_API_SECRET,
        fields,
      }),
    },
  )
}

/** Gives back Kit's answer as it is, which can be `{error}`. */
export async function setConvertkitSubscriberFields(
  subscriber: FieldsOwner,
  fields: Record<string, string>,
) {
  return await putFields(subscriber, fields, (res) => res.json())
}

/**
 * Whether Kit saved the fields. False when it refuses them for this person.
 * Throws when Kit is down or our key is wrong, so the caller can try again.
 */
export async function saveSubscriberFields(
  subscriber: FieldsOwner,
  fields: Record<string, string>,
) {
  const {status, body} = await putFields(subscriber, fields, async (res) => ({
    status: res.status,
    body: res.ok ? await res.json() : undefined,
  }))
  if (isRefusal(status)) return false
  if (!body || body.error) {
    throw Object.assign(new Error(`Kit did not save: status ${status}`), {
      status,
    })
  }
  return true
}

export async function createConvertkitCustomField(
  customField: string,
  subscriber: {fields?: Record<string, string | null>; id: string | number},
) {
  try {
    if (!process.env.CONVERTKIT_API_SECRET) {
      console.warn('set CONVERTKIT_API_SECRET')
      return
    }

    console.log('create fields subscriber', subscriber?.id)
    console.log('create fields customField', customField)
    subscriber = await fetchSubscriber(subscriber.id)

    const fieldExists = subscriber?.fields
      ? !isEmpty(
          find(
            Object.keys(subscriber.fields),
            (field) => field === customField,
          ),
        )
      : false

    if (!fieldExists) {
      await fetch(`${convertkitBaseUrl}/custom_fields`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          api_secret: process.env.CONVERTKIT_API_SECRET,
          label: customField,
        }),
      })
    }
  } catch (e) {
    console.log(errorFacts(e))
    console.debug(`convertkit field not created: ${customField}`)
  }
}

export async function subscribeToTag(email: string, tagId: string) {
  if (
    !process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN &&
    !process.env.CONVERTKIT_PUBLIC_TOKEN
  ) {
    console.warn('set NEXT_PUBLIC_CONVERTKIT_TOKEN or CONVERTKIT_PUBLIC_TOKEN')
    return
  }
  await fetch(`${convertkitBaseUrl}/tags/${tagId}/subscribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      api_key:
        process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN ||
        process.env.CONVERTKIT_PUBLIC_TOKEN,
      email,
    }),
  })
}

export async function createConvertkitTag(name: string) {
  if (!process.env.CONVERTKIT_API_SECRET) {
    console.warn('set CONVERTKIT_API_SECRET')
    return null
  }

  try {
    const response = await fetch(`${convertkitBaseUrl}/tags`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        api_secret: process.env.CONVERTKIT_API_SECRET,
        name,
      }),
    })

    if (!response.ok) {
      console.error(`Failed to create tag: ${response.statusText}`)
      return null
    }

    const data = await response.json()
    console.log('Tag created successfully')
    return data
  } catch (error) {
    console.error('Error creating tag:', error)
    return null
  }
}

export async function subscribeToForm(options: {
  email: string
  first_name?: string
  formId: string
  fields?: Record<string, string>
}) {
  console.log('subscribing to form')

  if (
    !process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN &&
    !process.env.CONVERTKIT_PUBLIC_TOKEN
  ) {
    console.warn('set NEXT_PUBLIC_CONVERTKIT_TOKEN or CONVERTKIT_PUBLIC_TOKEN')
    return
  }

  return fetch(`${convertkitBaseUrl}/forms/${options.formId}/subscribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      api_key:
        process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN ||
        process.env.CONVERTKIT_PUBLIC_TOKEN,
      email: options.email,
      first_name: options.first_name,
      fields: options.fields,
    }),
  })
    .then((res) => res.json())
    .then(({subscription}: any) => {
      return subscription.subscriber
    })
}

export const getSubscriberByEmail = async <T = {email: string}>(
  email: string,
): Promise<T | undefined> => {
  const {subscribers} = await readKit(
    `${convertkitBaseUrl}/subscribers?${new URLSearchParams({
      email_address: email,
      api_secret: process.env.CONVERTKIT_API_SECRET ?? '',
    })}`,
    (response) => response.json(),
  )

  return first<T>(subscribers)
}

export async function hasActiveConvertkitSubscription(email: string) {
  const secret = process.env.CONVERTKIT_API_SECRET
  if (!secret?.trim()) throw new Error('Kit lookup is not configured')
  const {status, body} = await readKit(
    `${convertkitBaseUrl.replace(/\/$/, '')}/subscribers?${new URLSearchParams({
      email_address: email,
      api_secret: secret,
    })}`,
    async (response) => ({
      status: response.status,
      body: response.ok ? await response.json() : undefined,
    }),
  )
  if (!body) {
    throw Object.assign(new Error('Kit subscriber lookup failed'), {status})
  }
  const {subscribers} = body
  if (!Array.isArray(subscribers))
    throw new Error('Invalid Kit lookup response')
  return subscribers.some(
    (subscriber) =>
      subscriber?.state === 'active' &&
      typeof subscriber.email_address === 'string' &&
      subscriber.email_address.toLowerCase() === email.toLowerCase(),
  )
}

export async function fetchSubscriber(convertkitId: string | number) {
  if (!process.env.CONVERTKIT_API_SECRET) {
    console.warn('set CONVERTKIT_API_SECRET')
    return
  }

  let subscriber

  if (convertkitId) {
    const subscriberUrl = `${convertkitBaseUrl}/subscribers/${convertkitId}?api_secret=${process.env.CONVERTKIT_API_SECRET}`
    subscriber = await readKit(subscriberUrl, (res) =>
      res.ok ? res.json() : res.text(),
    )
      .then((res: any) => {
        if (res === 'Retry Later') {
          throw Object.assign(new Error('convertkit-rate-limited'), {
            code: 'convertkit-rate-limited',
          })
        }
        const subscriber = res.subscriber
        return subscriber
      })
      .catch((e) => {
        console.error('CONVERTKIT_FETCH_SUBSCRIBER_ERROR', errorFacts(e))
        return undefined
      })
  }

  if (isEmpty(subscriber)) return

  const tagsApiUrl = `${convertkitBaseUrl}/subscribers/${
    subscriber.id
  }/tags?api_key=${
    process.env.NEXT_PUBLIC_CONVERTKIT_TOKEN ||
    process.env.CONVERTKIT_PUBLIC_TOKEN
  }`
  const tags = await readKit(tagsApiUrl, (res) => res.json())

  return {...subscriber, tags}
}
