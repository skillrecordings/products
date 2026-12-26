/**
 * The email somebody just claimed a seat with, for the page that tells them to
 * check their inbox. It stays in their open tab: the page's address has no id
 * or email in it, and shows nobody's to anyone else.
 */
let claimedEmail: string | undefined

export const setClaimedEmail = (email: string) => {
  claimedEmail = email
}

export const getClaimedEmail = () => claimedEmail
