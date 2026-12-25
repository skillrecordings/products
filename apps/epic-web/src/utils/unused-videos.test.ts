/** @jest-environment node */
import {readdirSync, readFileSync} from 'fs'
import path from 'path'

// Without this setting the videos are open, and nothing would say so.
test.each(['.env.production', '.env.development'])(
  '%s keeps videos that nothing shows for staff',
  (file) => {
    const settings = readFileSync(
      path.resolve(__dirname, '../..', file),
      'utf8',
    )
    expect(settings.split('\n')).toContain(
      'NEXT_PUBLIC_UNUSED_VIDEOS_FOR_STAFF=true',
    )
  },
)

// The other sites have videos that people watch and that no lesson lists.
test('no other site has the setting', () => {
  const apps = path.resolve(__dirname, '../../..')
  const folders = readdirSync(apps, {withFileTypes: true})
    .filter((entry) => entry.isDirectory())
    .map(({name}) => name)
  const sites = folders.filter((app) =>
    readdirSync(path.join(apps, app))
      .filter((file) => file.startsWith('.env') && !file.endsWith('.local'))
      .some((file) =>
        readFileSync(path.join(apps, app, file), 'utf8').includes(
          'UNUSED_VIDEOS_FOR_STAFF',
        ),
      ),
  )
  expect(sites).toEqual(['epic-web'])
})
