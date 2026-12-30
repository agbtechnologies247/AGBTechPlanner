/**
 * Zero-lock fractional indexing (LexoRank-style base-36 lexicographic rank generator).
 * Allows O(1) drag-and-drop card reordering by updating only the moved card's `positionRank`
 * string instead of renumbering every sibling row in a column.
 */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = ALPHABET.length; // 36
const MID_CHAR = ALPHABET[Math.floor(BASE / 2)]; // 'i'

function toDigit(ch: string): number {
  const idx = ALPHABET.indexOf(ch);
  return idx === -1 ? 0 : idx;
}

function stripBucket(rank: string): { bucket: string; value: string } {
  const pipeIdx = rank.indexOf('|');
  if (pipeIdx === -1) return { bucket: '0', value: rank.replace(/:$/, '') };
  return {
    bucket: rank.slice(0, pipeIdx),
    value: rank.slice(pipeIdx + 1).replace(/:$/, ''),
  };
}

function fromBase36(s: string): bigint {
  let val = 0n;
  for (let i = 0; i < s.length; i++) {
    val = val * BigInt(BASE) + BigInt(toDigit(s[i]));
  }
  return val;
}

function toBase36Padded(val: bigint, length: number): string {
  const raw = val.toString(BASE);
  return raw.padStart(length, '0');
}

/**
 * Exact fixed-width base-36 fractional midpoint.
 * Because `lower`, `mid`, and `upper` share length `len` (when extended),
 * the trailing `:` sentinel never inverts ASCII/SQL ordering even for digits `0`-`9`
 * (since `':'` is ASCII 58 > `'9'` ASCII 57).
 */
function midpoint(a: string, b: string): string {
  let len = Math.max(a.length, b.length, 6);
  let pa = a.padEnd(len, '0');
  let pb = b.padEnd(len, '0');
  let bigA = fromBase36(pa);
  let bigB = fromBase36(pb);

  // If strings are equal after right-padding (e.g. a='010000' vs b='0100000'), extend once.
  if (bigA >= bigB) {
    return `${a}${MID_CHAR}`;
  }

  while (bigB - bigA <= 1n) {
    len += 1;
    pa = `${pa}0`;
    pb = `${pb}0`;
    bigA = bigA * BigInt(BASE);
    bigB = bigB * BigInt(BASE);
  }

  const mid = (bigA + bigB) / 2n;
  return toBase36Padded(mid, len);
}

export function initialRank(index: number): string {
  const clamped = Math.max(0, Math.min(index, 999));
  // Spread items across base-36 range leaving wide gaps for inserts
  const value = (clamped + 1) * 46656; // 36^3 step
  return `0|${value.toString(36).padStart(6, '0')}:`;
}

export function rankBetween(prevRank?: string | null, nextRank?: string | null): string {
  const lower = prevRank ? stripBucket(prevRank).value : '000000';
  const upper = nextRank ? stripBucket(nextRank).value : 'zzzzzz';
  const bucket = prevRank
    ? stripBucket(prevRank).bucket
    : nextRank
      ? stripBucket(nextRank).bucket
      : '0';

  if (lower >= upper) {
    // Fallback rebalancing marker if ranks ever collide after extreme churn
    return `${bucket}|${lower}${MID_CHAR}:`;
  }

  return `${bucket}|${midpoint(lower, upper)}:`;
}

export function compareRanks(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function needsRebalance(rank: string, maxLength = 24): boolean {
  return stripBucket(rank).value.length > maxLength;
}
