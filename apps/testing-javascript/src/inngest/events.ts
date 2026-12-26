export const OAUTH_PROVIDER_ACCOUNT_LINKED_EVENT =
  'user/oauth-provider-account-linked'

export type OauthProviderAccountLinked = {
  name: typeof OAUTH_PROVIDER_ACCOUNT_LINKED_EVENT
  data: {
    /**
     * `id` is our own. Without it, `providerAccountId` names the link.
     * Never add the provider's keys: Inngest keeps every event.
     */
    account: {provider: string; id?: string; providerAccountId?: string}
  }
}
