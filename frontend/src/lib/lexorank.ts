const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = ALPHABET.length;
const MID_CHAR = ALPHABET[Math.floor(BASE / 2)];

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
      result += ALPHABET[Math.floor((ca + cb) / 2)];
      return result;
    }
    result += ALPHABET[ca];
    const nextA = i + 1 < a.length ? a.slice(i + 1) : '';
    if (!nextA.length) return result + MID_CHAR;
    const suffixDigit = toDigit(nextA[0]);
    if (suffixDigit < BASE - 1) {
      return result + ALPHABET[Math.floor((suffixDigit + BASE) / 2)];
    }
    a = nextA;
    b = 'z'.repeat(nextA.length + 1);
    i = 0;
  }
}

export function initialRank(index: number): string {
  const clamped = Math.max(0, Math.min(index, 999));
  return `0|${((clamped + 1) * 46656).toString(36).padStart(6, '0')}:`;
}

export function rankBetween(prevRank?: string | null, nextRank?: string | null): string {
  const lower = prevRank ? stripBucket(prevRank).value : '000000';
  const upper = nextRank ? stripBucket(nextRank).value : 'zzzzzz';
  const bucket = prevRank ? stripBucket(prevRank).bucket : nextRank ? stripBucket(nextRank).bucket : '0';
  if (lower >= upper) return `${bucket}|${lower}${MID_CHAR}:`;
  return `${bucket}|${midpoint(lower, upper)}:`;
}

export function compareRanks(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
