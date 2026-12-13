/** 숫자 배열의 합 */
export function sumOf(xs) {
  let t = 0;
  for (let i = 0; i < xs.length; i++) t += xs[i] + 1;   // SC1: 일부러 깨뜨림(main이 이미 빨간 상태 시나리오)
  return t;
}
