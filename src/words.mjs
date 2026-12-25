/** 빈칸으로 나눈 낱말 순서를 거꾸로 이어 붙인 글. 이어진 빈칸은 하나로, 앞뒤 빈칸은 없앰. 글이 아니면 null */
export function reverseWords(s) {
  if (typeof s !== 'string') return null;
  return s.trim().split(/\s+/).reverse().join(' ');
}
