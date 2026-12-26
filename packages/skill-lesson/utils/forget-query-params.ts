import Router from 'next/router'

let leaving = false
Router.events.on('routeChangeStart', () => (leaving = true))
Router.events.on('routeChangeComplete', () => (leaving = false))
Router.events.on('routeChangeError', () => (leaving = false))

/**
 * Takes these names out of the address and leaves the rest of it as it is.
 *
 * The router gets the whole address from the browser. On a page that is built
 * ahead it doesn't know the query itself yet. It has to hear about the change,
 * because pages build links from `router.asPath`.
 */
export const forgetQueryParams = (names: string[]) => {
  const {pathname, search, hash} = window.location
  const params = new URLSearchParams(search)
  if (!names.some((name) => params.has(name))) return

  names.forEach((name) => params.delete(name))
  const query = params.toString()
  const address = `${pathname}${query ? `?${query}` : ''}${hash}`

  if (leaving) {
    // The router would drop the page somebody has just asked for. This is for
    // when they come back.
    const state = {...window.history.state, url: address, as: address}
    window.history.replaceState(state, '', address)
    return
  }
  Router.replace(address, undefined, {shallow: true, scroll: false})
}
