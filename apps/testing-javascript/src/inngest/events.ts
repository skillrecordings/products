export const OAUTH_PROVIDER_ACCOUNT_LINKED_EVENT =
  'user/oauth-provider-account-linked'

export type OauthProviderAccountLinked = {
  name: typeof OAUTH_PROVIDER_ACCOUNT_LINKED_EVENT
  data: {
    /**
     * `id` is our own. Events sent before it was added have the provider's id
     * instead. Never add the provider's keys: Inngest keeps every event.
     */
    account: {provider: string; id?: string; providerAccountId?: string}
  }
}
