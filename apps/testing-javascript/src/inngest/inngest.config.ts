import {inngest} from './inngest.server'
import {discordAccountLinked} from '@/inngest/functions/discord/discord-account-linked'
import {syncDiscordRoles} from '@/inngest/functions/discord/sync-discord-roles'
import {retryPurchaseTagging} from '@skillrecordings/skill-api/dist/core/services/convertkit/retry-purchase-tagging'

export const inngestConfig = {
  client: inngest,
  functions: [
    discordAccountLinked,
    syncDiscordRoles,
    retryPurchaseTagging(inngest),
  ],
}
