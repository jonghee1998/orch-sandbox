// 시험장: 데이터 계산 코드 흉내. 이 경로를 바꾸면 전체(무거운) 테스트가 돌아야 한다.

/** 숫자 목록의 평균. 숫자가 아닌 값은 건너뛰고, 남는 게 없거나 합·결과가 유한하지 않으면(넘침) null. */
export function average(values) {
  const nums = (values ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return null;
  const sum = nums.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum)) return null;
  const result = sum / nums.length;
  return Number.isFinite(result) ? result : null;
}

/** 숫자 목록의 중앙값. 숫자가 아닌 값은 건너뛰고, 남는 게 없으면 null. 짝수 개면 가운데 두 값의 평균. */
export function median(values) {
  const nums = (values ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return null;
  nums.sort((a, b) => a - b);
  const mid = nums.length >> 1;
  if (nums.length % 2) return nums[mid];
  const a = nums[mid - 1];
  const b = nums[mid];
  // 부호가 다르면 합이 넘칠 수 없고, 같으면 차이가 넘칠 수 없다.
  return a < 0 !== b < 0 ? (a + b) / 2 : a + (b - a) / 2;
}

/** 변화율 (next-prev)/|prev|. 둘 중 하나가 유한한 숫자가 아니거나 prev가 0이면 null. */
export function changeRate(prev, next) {
  if (typeof prev !== "number" || typeof next !== "number") return null;
  if (!Number.isFinite(prev) || !Number.isFinite(next) || prev === 0) return null;
  // 부호가 다르면 next - prev가 넘칠 수 있으므로 next/|prev| - sign(prev)로 계산한다.
  if (prev < 0 !== next < 0 && next !== 0) return next / Math.abs(prev) + (prev < 0 ? 1 : -1);
  return (next - prev) / Math.abs(prev);
}

/** 숫자 목록의 최댓값 - 최솟값. 숫자가 아닌 값은 건너뛰고, 남는 게 없으면 null. */
export function spread(values) {
  let min = Infinity;
  let max = -Infinity;
  let found = false;
  for (const v of values ?? []) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    found = true;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return found ? max - min : null;
}
