/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import * as mysql from 'mysql2/promise'
import {getStaticPaths} from 'pages/tips/[tip]'

jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({prisma: {}}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('templates/tip-template', () => () => null)
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))

const tip = (slug: string, fields: Record<string, string>) => ({
  id: slug,
  type: 'post',
  fields: {slug, title: slug, postType: 'tip', ...fields},
})

// The sitemap lists every page made at build time.
test('only listed tips are made at build time', async () => {
  const rows = [
    tip('public', {state: 'published', visibility: 'public'}),
    tip('unlisted', {state: 'published', visibility: 'unlisted'}),
    tip('private', {state: 'published', visibility: 'private'}),
    tip('draft', {state: 'draft', visibility: 'public'}),
  ]
  jest.mocked(mysql.createConnection).mockResolvedValue({
    execute: async () => [rows],
    end: async () => {},
  } as any)
  ;(sanityClient.fetch as jest.Mock).mockResolvedValue([])

  await expect(getStaticPaths({})).resolves.toEqual({
    paths: [{params: {tip: 'public'}}],
    fallback: 'blocking',
  })
  expect(sanityClient.fetch).toHaveBeenCalledWith(
    expect.stringContaining('state == "published"'),
  )
})
