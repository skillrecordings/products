/** @jest-environment node */
import {readFileSync} from 'fs'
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
