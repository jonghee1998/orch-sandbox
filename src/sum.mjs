/** 숫자 배열의 합 */
export function sumOf(xs) {
  let t = 0;
  for (let i = 1; i < xs.length; i++) t += xs[i];
  return t;
}
