import {readdirSync, readFileSync} from 'fs'
import path from 'path'
import ts from 'typescript'
import * as helper from './send-less-to-sentry'

const {sendLessToSentry} = helper
const apps = path.resolve(__dirname, '../../../apps')
const configs = readdirSync(apps, {withFileTypes: true})
  .filter((app) => app.isDirectory())
  .flatMap(({name}) =>
    readdirSync(path.join(apps, name))
      .filter((file) => /^sentry\..*config\.\w+$/.test(file))
      .map((file) => `${name}/${file}`),
  )

/** Runs a config file and gives back what it passes to `Sentry.init`. */
function readOptions(file: string) {
  const init = jest.fn()
  const {outputText} = ts.transpileModule(
    readFileSync(path.join(apps, file), 'utf8'),
    {compilerOptions: {module: ts.ModuleKind.CommonJS}},
  )
  const modules: Record<string, unknown> = {
    '@sentry/nextjs': {init},
    '@skillrecordings/skill-lesson/utils/send-less-to-sentry': helper,
  }
  new Function('require', 'exports', outputText)(
    (name: string) => modules[name],
    {},
  )
  expect(init).toHaveBeenCalledTimes(1)
  return init.mock.calls[0][0]
}

// These sites send Sentry errors only, with the request cut down. This stands
// in for the full cleaner (see each next.config.js), which will replace it.
describe('every Sentry config', () => {
  it('is found', () => {
    expect(configs).toEqual(
      ['epic-web', 'total-typescript'].flatMap((app) =>
        ['client', 'edge', 'server'].map((k) => `${app}/sentry.${k}.config.js`),
      ),
    )
  })

  it.each(configs)('%s sends errors only, cut down', (file) => {
    const options = readOptions(file)
    // Asked first, so a caller's `sentry-trace` header can't start a trace.
    expect(options.tracesSampler({parentSampled: true})).toBe(0)
    expect(options.profilesSampleRate ?? 0).toBe(0)
    expect(options.replaysSessionSampleRate ?? 0).toBe(0)
    expect(options.replaysOnErrorSampleRate ?? 0).toBe(0)
    expect(
      options.beforeSend({request: {url: '/a?token=x', data: 'x'}}),
    ).toEqual({request: {url: '/a', headers: {}}})
    if (!file.includes('client')) expect(options.maxBreadcrumbs).toBe(0)
  })
})

describe('sendLessToSentry', () => {
  it('keeps the error itself', () => {
    const event = {
      release: 'r1',
      fingerprint: ['same'],
      message: 'Is it down? Yes',
      exception: {
        values: [
          {type: 'Error', value: 'no lesson', stacktrace: {frames: []}},
          {type: 'Error'},
        ],
      },
    }
    expect(sendLessToSentry(event)).toEqual(event)
  })

  it('keeps only plain facts about the request', () => {
    const {request} = sendLessToSentry({
      request: {
        method: 'POST',
        url: 'https://site.test/login?email=a%40b.test#t=1',
        query_string: 'email=a%40b.test',
        cookies: {session: 'x'},
        data: '{"password":"x"}',
        env: {KEY: 'x'},
        headers: {
          Host: 'site.test',
          'user-agent': 'browser',
          cookie: 'session=x',
          Authorization: 'Bearer x',
          'x-skill-token': 'x',
          Referer: 'https://site.test/reset?token=x',
        },
      },
    })
    expect(request).toEqual({
      method: 'POST',
      url: 'https://site.test/login',
      headers: {
        Host: 'site.test',
        'user-agent': 'browser',
        Referer: 'https://site.test/reset',
      },
    })
  })

  it('cuts an address at the `#` too', () => {
    const {request} = sendLessToSentry({
      request: {
        url: 'https://site.test/login#token=x',
        headers: {referer: 'https://site.test/reset#token=x'},
      },
    })
    expect(request).toEqual({
      url: 'https://site.test/login',
      headers: {referer: 'https://site.test/reset'},
    })
  })

  it('cuts addresses named in the error', () => {
    const text = 'request to https://api.test/v3/people?key=x&q=1 failed'
    const sent = sendLessToSentry({
      message: text,
      exception: {values: [{type: 'FetchError', value: text}]},
    })
    const cut = 'request to https://api.test/v3/people failed'
    expect(sent.message).toBe(cut)
    expect(sent.exception?.values?.[0]).toEqual({
      type: 'FetchError',
      value: cut,
    })
  })

  it('is quick on a long message', () => {
    const long = '/a'.repeat(100_000)
    const start = Date.now()
    expect(sendLessToSentry({message: long}).message).toBe(long)
    expect(Date.now() - start).toBeLessThan(500)
  })

  it('keeps the trail in the browser, without queries', () => {
    const sent = sendLessToSentry({
      breadcrumbs: [
        {category: 'navigation', data: {from: '/a?token=x', to: '/b#t=x'}},
        {category: 'fetch', data: {url: '/api?code=x', status_code: 200}},
        {
          category: 'console',
          message: 'got /api?code=x',
          data: {arguments: ['got', {url: 'https://a.test/?code=x'}]},
        },
      ],
    })
    expect(sent.breadcrumbs).toEqual([
      {category: 'navigation', data: {from: '/a', to: '/b'}},
      {category: 'fetch', data: {url: '/api', status_code: 200}},
      {
        category: 'console',
        message: 'got /api',
        data: {arguments: ['got', {url: 'https://a.test/'}]},
      },
    ])
  })
})
