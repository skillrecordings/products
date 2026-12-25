import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'

const theme = 'material-palenight'
const PREVIEW_LENGTH = 300

export const serializeBody = (body: string) =>
  serializeMDX(body, {
    syntaxHighlighterOptions: {theme, showCopyButton: true},
  })

/** The start of a lesson's text, or null when it has none. */
export const serializeBodyPreview = async (body: unknown) =>
  typeof body === 'string'
    ? await serializeMDX(body.substring(0, PREVIEW_LENGTH), {
        syntaxHighlighterOptions: {theme},
      })
    : null
