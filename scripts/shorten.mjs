/** 글이 n자를 넘으면 앞 n-1자와 말줄임표로 줄인다. 글이 아니면 빈 글. */
export const shorten = (text, n) => (typeof text !== "string" ? "" : text.length <= n ? text : `${text.slice(0, n - 1)}…`);
