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

function midpoint(a: string, b: string): string {
  // Ensure lexicographic invariant a < b
  let i = 0;
  let result = '';

  while (true) {
    const ca = i < a.length ? toDigit(a[i]) : 0;
    const cb = i < b.length ? toDigit(b[i]) : BASE;

    if (ca === cb) {
      result += ALPHABET[ca];
      i++;
      continue;
    }

    if (cb - ca > 1) {
      const mid = Math.floor((ca + cb) / 2);
      result += ALPHABET[mid];
      return result;
    }

    // Digits are adjacent (e.g. 'a' and 'b'): keep ca and bisect the suffix.
    result += ALPHABET[ca];
    const nextA = i + 1 < a.length ? a.slice(i + 1) : '';
    if (nextA.length === 0) {
      return result + MID_CHAR;
    }
    const suffixDigit = toDigit(nextA[0]);
    if (suffixDigit < BASE - 1) {
      const midSuffix = Math.floor((suffixDigit + BASE) / 2);
      return result + ALPHABET[midSuffix];
    }
    // Carry on with high digits
    a = nextA;
    b = 'z'.repeat(nextA.length + 1);
    i = 0;
    continue;
  }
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
