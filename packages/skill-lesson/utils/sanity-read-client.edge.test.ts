import {execFileSync} from 'child_process'

const TOKEN = 'made-up-read-token'

/**
 * Next's edge runtime gets a different build of the Sanity client, which jest
 * can't load. Run it in Node under the same export condition, with no network.
 */
const script = `
import {inspect} from 'node:util'
import {createClient} from '@sanity/client'
import {createSanityReadClient, rethrowIfReadFailed} from './utils/sanity-read-client.ts'

const config = {projectId: 'testproject', dataset: 'production', apiVersion: '2021-10-19', useCdn: true, maxRetries: 0}
const leaks = (value) => inspect(value, {depth: Infinity, showHidden: true}).includes('${TOKEN}')
const logged = []
console.error = (...args) => logged.push(args)
const down = async () => { throw new Error('network down') }
const failure = (promise) => promise.then(() => { throw new Error('expected a failure') }, (error) => error)

globalThis.fetch = down
const plainError = await failure(createClient({...config, token: '${TOKEN}'}).fetch('*'))
const readError = await failure(createSanityReadClient(config).fetch('*'))

let calls = 0
globalThis.fetch = async () => calls++ ? down() : Response.json({result: null})
const checkError = await failure(createSanityReadClient(config).fetch('*[0]'))
const passesOn = (error) => { try { rethrowIfReadFailed(error); return false } catch { return true } }

console.log(JSON.stringify({
  plainErrorLeaks: leaks(plainError),
  readErrorLeaks: leaks(readError),
  checkErrorLeaks: leaks(checkError),
  passedOn: passesOn(readError) && passesOn(checkError),
  calls,
  logged: logged.length,
  logLeaks: leaks(logged),
}))
`

it('keeps the token out of errors and logs on the edge', () => {
  const output = execFileSync(
    process.execPath,
    ['--conditions=edge-light', '--input-type=module', '--eval', script],
    {
      cwd: `${__dirname}/..`,
      env: {...process.env, NODE_OPTIONS: '', SANITY_API_READ_TOKEN: TOKEN},
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  expect(JSON.parse(output)).toEqual({
    plainErrorLeaks: true, // what the wrapper is for
    readErrorLeaks: false,
    checkErrorLeaks: false,
    passedOn: true,
    calls: 2,
    logged: 1,
    logLeaks: false,
  })
}, 30_000)
