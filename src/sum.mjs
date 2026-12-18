/** 숫자 배열의 합 */
export function sumOf(xs) {
  let t = 0;
  for (let i = 0; i < xs.length; i++) t += xs[i];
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
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}
