// 시험장: 데이터 계산 코드 흉내. 이 경로를 바꾸면 전체(무거운) 테스트가 돌아야 한다.

/** 숫자 목록의 평균. 숫자가 아닌 값은 건너뛰고, 남는 게 없으면 null. */
export function average(values) {
  const nums = (values ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

/** 숫자 목록의 중앙값. 숫자가 아닌 값은 건너뛰고, 남는 게 없으면 null. 짝수 개면 가운데 두 값의 평균. */
export function median(values) {
  const nums = (values ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return null;
  nums.sort((a, b) => a - b);
  const mid = nums.length >> 1;
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}
