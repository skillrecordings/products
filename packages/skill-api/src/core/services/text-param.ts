import type {IncomingRequest} from '../index'

/** A value sent in the address or the body, or nothing if it isn't text. */
export function textParam(
  {query, body}: Pick<IncomingRequest, 'query' | 'body'>,
  name: string,
): string {
  const value = query?.[name] || body?.[name]
  return typeof value === 'string' ? value : ''
}
