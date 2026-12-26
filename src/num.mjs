// 소수 digits자리로 반올림. 숫자의 십진 표기(toString) 기준, 0.5는 0에서 먼 쪽.
export function roundTo(x, digits) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  if (!Number.isInteger(digits) || digits < 0 || digits > 10) return null;
  const neg = x < 0;
  const [mant, expStr] = Math.abs(x).toString().split('e');
  const [int, frac = ''] = mant.split('.');
  const scale = frac.length - Number(expStr ?? 0); // 값 = 정수열 × 10^-scale
  if (scale <= digits) return x === 0 ? 0 : x;
  const drop = BigInt(scale - digits);
  const div = 10n ** drop;
  const n = BigInt(int + frac);
  let q = n / div;
  if ((n % div) * 2n >= div) q += 1n;
  const r = Number(`${q}e-${digits}`);
  if (r === 0) return 0;
  return neg ? -r : r;
}

export function clampNumber(x, lo, hi) {
  for (const v of [x, lo, hi]) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  }
  if (lo > hi) return null;
  const r = x < lo ? lo : x > hi ? hi : x;
  return r === 0 ? 0 : r;
}

// 정수가 아니면 min. min·max는 정수이고 min <= max라고 본다(검사하지 않음).
export function clampInt(value, min, max) {
  if (!Number.isInteger(value) || value < min) return min;
  return value > max ? max : value;
}

// clampInt와 같은 규칙: 정수가 아니면 min, 정수는 min~max 안으로 자른다.
export function keepWhole(value, min, max) {
  return clampInt(value, min, max);
}
