/** A seed phrase is 64 hex chars, shown and typed as 8 parts of 8. */
export const SEED_PART_COUNT = 8
export const SEED_PART_LENGTH = 8

/** Pointer moves needed before a phrase can be generated. */
export const ENTROPY_POINTS_TARGET = 80
/** Moves shorter than this are ignored, so jitter does not count as entropy. */
export const ENTROPY_MIN_DISTANCE = 8

export type EntropyPoint = {x: number; y: number; t: number}

/** Whether the pointer moved far enough from the previous point to count. */
export function isFarEnough(
  previous: EntropyPoint | undefined,
  next: EntropyPoint,
): boolean {
  if (!previous) return true
  return (
    Math.hypot(next.x - previous.x, next.y - previous.y) >= ENTROPY_MIN_DISTANCE
  )
}

/**
 * Hashes pointer movements together with CSPRNG bytes. The CSPRNG alone is
 * enough for security; the movements make the moment feel tangible to people.
 */
export async function generateSeedPhrase(
  points: EntropyPoint[],
): Promise<string> {
  const movements = points
    .map(p => `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.t)}`)
    .join('|')
  const random = toHex(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${movements}|${random}`),
  )
  return splitSeedParts(toHex(new Uint8Array(digest))).join(' ')
}

/** Splits pasted text into parts, ignoring any whitespace the person copied along. */
export function splitSeedParts(text: string): string[] {
  const compact = text.replace(/\s+/g, '')
  return Array.from({length: SEED_PART_COUNT}, (_, i) =>
    compact.slice(i * SEED_PART_LENGTH, (i + 1) * SEED_PART_LENGTH),
  )
}

/**
 * The phrase exactly as the key was derived from before: parts joined by single
 * spaces, lower case. Generated phrases are lower-case hex, so a phrase copied
 * from paper in capitals derives the same key.
 */
export function joinSeedParts(parts: string[]): string {
  return parts.join(' ').trim().toLowerCase()
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
