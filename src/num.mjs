export function clampNumber(x, lo, hi) {
  for (const v of [x, lo, hi]) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  }
  if (lo > hi) return null;
  const r = x < lo ? lo : x > hi ? hi : x;
  return r === 0 ? 0 : r;
}
