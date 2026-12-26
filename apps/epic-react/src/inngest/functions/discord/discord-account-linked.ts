import {DiscordError, DiscordMember} from '@/lib/discord'
import {fetchAsDiscordBot, fetchJsonAsDiscordBot} from '@/lib/discord-query'
import {OAUTH_PROVIDER_ACCOUNT_LINKED_EVENT} from '@/inngest/events'
import {inngest} from '@/inngest/inngest.server'
import {prisma} from '@skillrecordings/database'
import {syncDiscordRoles} from '@/inngest/functions/discord/sync-discord-roles'

export const discordAccountLinked = inngest.createFunction(
  {
    id: `discord-account-linked`,
    name: 'Discord Account Linked',
  },
  {
    event: OAUTH_PROVIDER_ACCOUNT_LINKED_EVENT,
    if: 'event.data.account.provider == "discord"',
  },
  async ({event, step}) => {
    const {id, providerAccountId} = event.data.account
    const userId = event.user.id
    // Without either, this could be another link of the same person.
    if (!id && !providerAccountId) return 'the event names no link'

    // Inngest keeps what a step returns, so read the key where it is used.
    await step.run('add user to discord', async () => {
      const account = await prisma.account.findFirst({
        where: {userId, provider: 'discord', id, providerAccountId},
        select: {access_token: true, providerAccountId: true},
      })
      if (!account) return 'no discord account found for user'

      const {status} = await fetchAsDiscordBot(
        `guilds/${process.env.DISCORD_GUILD_ID}/members/${account.providerAccountId}`,
        {
          method: 'PUT',
          body: JSON.stringify({access_token: account.access_token}),
          headers: {'Content-Type': 'application/json'},
        },
      )
      return {status}
    })

    await step.sleep('give discord a moment', '10s')

    const discordAccount = await step.run(
      'check if discord is connected',
      async () => {
        return prisma.account.findFirst({
          where: {userId, provider: 'discord'},
          select: {id: true},
        })
      },
    )

    if (discordAccount) {
      await step.invoke('sync-discord-roles', {
        function: syncDiscordRoles,
        data: {} as any,
        user: {id: userId},
      })

      return 'added to discord and synced roles'
    }

    return 'no discord account found for user'
  },
)
