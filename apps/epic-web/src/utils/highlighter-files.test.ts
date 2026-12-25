/** @jest-environment node */
import {existsSync, readdirSync} from 'fs'
import {createRequire} from 'module'
import path from 'path'

// Next packs these files with the API. A pattern that matches nothing is not
// an error there, and the highlighter would ask another site for its files.
test("the code highlighter's files are where the build looks for them", () => {
  const app = path.resolve(__dirname, '../..')
  const {outputFileTracingIncludes} = createRequire(__filename)(
    path.join(app, 'next.config.js'),
  )
  const patterns: string[] = outputFileTracingIncludes['/api/trpc/*']
  const theme = patterns.find((file) =>
    file.endsWith('/themes/material-palenight.json'),
  )
  const grammars = patterns.find((file) => file.endsWith('/grammars/*.json'))

  expect(existsSync(path.join(app, theme as string))).toBe(true)
  const languages = readdirSync(
    path.join(app, path.dirname(grammars as string)),
  )
  expect(languages).toEqual(
    expect.arrayContaining(['typescript.tmLanguage.json']),
  )
})
