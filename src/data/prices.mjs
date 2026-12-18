// 시험장: 데이터 계산 코드 흉내. 이 경로를 바꾸면 전체(무거운) 테스트가 돌아야 한다.

/** 숫자 목록의 평균. 숫자가 아닌 값은 건너뛰고, 남는 게 없으면 null. */
export function average(values) {
  const nums = (values ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}
