// 브라우저에서도 쓴다. 조문 자료를 읽는 laws.ts와 달리 자료를 끌고 오지 않는다.

export const squeeze = (text: string) => text.replace(/\s+/g, '');

/** 한 덩어리로 읽는 수: 14, 1,000만, 2천만, 1억 5천만, 천만. "다만", "만 19세"의 만은 앞에 수가 없어 들지 않는다. */
const NUMBER = /\d+(?:[.,]\d+)*(?:[십백천만억]+(?: ?\d+(?:[.,]\d+)*)?)*|[십백천만억]{2,}/g;

/**
 * 공백만 무시하고 글자가 같은 자리 [처음, 끝)을 찾는다.
 * "2천만원"을 "천만원"으로, "14일"을 "4일"로 자른 자리는 세지 않는다.
 */
export function findQuote(text: string, quote: string): [start: number, end: number] | undefined {
  const letters = Array.from(squeeze(quote), (char) => char.replace(/[\\^$.*+?()[\]{}|]/, '\\$&')).join('\\s*');
  const numbers = [...text.matchAll(NUMBER)].map((match) => [match.index, match.index + match[0].length] as const);
  const cuts = (at: number) => numbers.some(([start, end]) => start < at && at < end);
  // 겹치는 자리까지 모두 본다
  return [...text.matchAll(new RegExp(`(?=(${letters}))`, 'g'))]
    .map((match): [number, number] => [match.index, match.index + match[1]!.length])
    .find(([start, end]) => !cuts(start) && !cuts(end));
}
