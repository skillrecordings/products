import {timingSafeEqual} from 'node:crypto'

export function hasSkillSecret(header: unknown): boolean {
  const secret = process.env.SKILL_SECRET
  if (!secret?.trim() || typeof header !== 'string' || !header) return false

  // Compare exact string code units, without trimming or normalizing either value.
  const expected = Buffer.from(secret, 'utf16le')
  const provided = Buffer.from(header, 'utf16le')
  return (
    expected.length === provided.length && timingSafeEqual(expected, provided)
  )
}
