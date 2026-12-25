import {execFileSync} from 'child_process'

const TOKEN = 'made-up-read-token'

/**
 * Next's edge runtime gets a different build of the Sanity client, which jest
 * can't load. Run it in Node under the same export condition, with no network.
 */
const script = `
import {inspect} from 'node:util'
import {sanityClient} from './sanity-client.ts'

const leaks = (value) => inspect(value, {depth: Infinity, showHidden: true}).includes('${TOKEN}')
globalThis.fetch = async () => { throw new Error('network down') }
const failure = (client) => client.fetch('*', {}, {}).then(() => { throw new Error('expected a failure') }, (error) => error)

// A copy made by withConfig has the original fetch.
console.log(JSON.stringify({
  plainErrorLeaks: leaks(await failure(sanityClient.withConfig({}))),
  readErrorLeaks: leaks(await failure(sanityClient)),
}))
`

it('keeps the token out of errors on the edge', () => {
  const output = execFileSync(
    process.execPath,
    ['--conditions=edge-light', '--input-type=module', '--eval', script],
    {
      cwd: __dirname,
      env: {
        ...process.env,
        NODE_OPTIONS: '',
        NEXT_PUBLIC_SANITY_PROJECT_ID: 'testproject',
        NEXT_PUBLIC_SANITY_DATASET_ID: 'production',
        NEXT_PUBLIC_SANITY_API_VERSION: '2021-10-19',
        SANITY_API_READ_TOKEN: TOKEN,
      } as unknown as NodeJS.ProcessEnv,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  expect(JSON.parse(output)).toEqual({
    plainErrorLeaks: true, // what the wrapper is for
    readErrorLeaks: false,
  })
}, 60_000)
