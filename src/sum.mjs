/** 유한한 숫자만 더한 합. 배열이 아니면 0, 숫자 글자·NaN·무한대·null 등은 건너뜀 */
export function sumOf(xs) {
  if (!Array.isArray(xs)) return 0;
  let t = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (typeof x === "number" && Number.isFinite(x)) t += x;
  }
  return t;
}

/** 유한한 숫자만 골라 낸 평균. 배열이 아니거나 고른 숫자가 없으면 null */
export function averageOf(xs) {
  if (!Array.isArray(xs)) return null;
  const nums = xs.filter((x) => typeof x === "number" && Number.isFinite(x));
  if (nums.length === 0) return null;
  return sumOf(nums) / nums.length;
}

/** 유한한 숫자만 골라 낸 중앙값(짝수 개면 가운데 두 값의 평균). 배열이 아니거나 고른 숫자가 없으면 null */
export function medianOf(xs) {
  if (!Array.isArray(xs)) return null;
  const nums = xs.filter((x) => typeof x === "number" && Number.isFinite(x));
  if (nums.length === 0) return null;
  nums.sort((a, b) => a - b);
  const mid = nums.length >> 1;
  if (nums.length % 2 === 1) return nums[mid];
  const a = nums[mid - 1];
  const b = nums[mid];
  // 부호가 다르면 합이 넘칠 수 없고, 같으면 차이가 넘칠 수 없다.
  return a < 0 !== b < 0 ? (a + b) / 2 : a + (b - a) / 2;
}

/** 유한한 숫자만 골라 { count, sum, median }을 돌려준다. 숫자가 없으면 { count: 0, sum: 0, median: null } */
export function summaryOf(xs) {
  if (!Array.isArray(xs)) return { count: 0, sum: 0, median: null };
  const nums = xs.filter((x) => typeof x === "number" && Number.isFinite(x));
  if (nums.length === 0) return { count: 0, sum: 0, median: null };
  return { count: nums.length, sum: sumOf(nums), median: medianOf(nums) };
}
