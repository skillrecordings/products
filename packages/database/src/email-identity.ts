export class FoldedEmailCollisionError extends Error {
  constructor() {
    super('Email identity is ambiguous')
    this.name = 'FoldedEmailCollisionError'
  }
}

export function normalizeEmailIdentity(email: string): string {
  return email.trim().normalize('NFC').toLowerCase()
}

/** MySQL equality supplies candidates, not proof of email identity. */
export function findExactEmailUser<T extends {email: string}>(
  candidates: readonly T[],
  key: string,
): T | null {
  let match: T | null = null
  for (const candidate of candidates) {
    if (normalizeEmailIdentity(candidate.email) !== key) continue
    if (match !== null) return null
    match = candidate
  }
  return match
}
