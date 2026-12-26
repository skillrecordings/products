/** The path of an address like `router.asPath`, to build other addresses from. */
export const withoutQuery = (address: string) => address.split(/[?#]/)[0]
