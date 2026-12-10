import 'server-only'

import type {DiscordError, DiscordMember} from '@/lib/discord'

export async function fetchJsonAsDiscordBot<JsonType = unknown>(
  endpoint: string,
  config?: RequestInit,
) {
  const res = await fetchAsDiscordBot(endpoint, {
    ...config,
    headers: {
      'Content-Type': 'application/json',
      ...config?.headers,
    },
  })
  return (await res.json().catch((e) => e)) as JsonType
}

export async function fetchAsDiscordBot(
  endpoint: string,
  config?: RequestInit,
) {
  const url = new URL(`https://discord.com/api/${endpoint}`)
  return await fetch(url.toString(), {
    ...config,
    headers: {
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      ...config?.headers,
    },
  })
}

export async function getDiscordUser(accountId?: string | null) {
  if (!accountId) return null
  return fetchJsonAsDiscordBot<DiscordMember | DiscordError>(
    `guilds/${process.env.DISCORD_GUILD_ID}/members/${accountId}`,
  )
}
