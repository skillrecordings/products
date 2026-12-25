/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getStaticProps as workshop} from '../pages/workshops/[module]'
import {getStaticProps as bonus} from '../pages/bonuses/[module]'
import {getStaticProps as tutorial} from '../pages/tutorials/[module]'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: async (body) => body,
}))
jest.mock('../templates/workshop-template', () => () => null)
jest.mock('../templates/bonus-template', () => () => null)
jest.mock('../templates/tutorial-template', () => () => null)

test.each([
  ['workshop', workshop],
  ['bonus', bonus],
  ['tutorial', tutorial],
])(
  'a made-up %s is not found, but a failed read is an error',
  async (_name, page) => {
    const params = {module: 'made-up'}
    jest.mocked(sanityClient.fetch).mockResolvedValue(null)
    await expect(page({params})).resolves.toEqual({
      notFound: true,
      revalidate: 60,
    })
    // What the client makes of a web page, or of JSON without a result.
    jest.mocked(sanityClient.fetch).mockResolvedValue(undefined)
    await expect(page({params})).rejects.toThrow('no result')
    jest.mocked(sanityClient.fetch).mockRejectedValue(new Error('busy'))
    await expect(page({params})).rejects.toThrow('busy')
  },
)
