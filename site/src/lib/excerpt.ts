import { findQuote } from './quote.ts';

/** 딸린 호·목이 이보다 많으면 인용한 것만 싣는다. "각 호"를 가리키는 것 가운데 도로교통법 제93조제1항(38줄)과 제82조제2항(21줄)이 걸린다. */
const MAX_ITEMS = 20;

/**
 * 인쇄에 남길 줄. 인용한 줄과 그것을 이끄는 줄(목 → 호 → 항)을 싣는다.
 * 싣는 줄이 "각 호"나 "각 목"을 가리키거나 딸린 호·목을 하나도 인용하지 않았으면 그 호·목도 모두 싣는다.
 * 요건이나 예외의 일부만 종이에 남으면 그것이 전부인 것처럼 읽힌다.
 */
export function excerptLines(text: string, quotes: string[]): boolean[] {
  const lines = text.split('\n');
  const indents = lines.map((line) => line.search(/\S|$/));
  const ranges = quotes.map((quote) => findQuote(text, quote)).filter((range) => range !== undefined);
  let at = 0;
  const cited = lines.map((line) => {
    const [from, to] = [at, at + line.length];
    at = to + 1;
    return ranges.some(([start, end]) => start < to && end > from);
  });

  const keep = [...cited];
  cited.forEach((yes, i) => {
    let indent = yes ? indents[i]! : 0;
    for (let up = i - 1; indent > 0 && up >= 0; up -= 1) {
      if (indents[up]! >= indent) continue;
      indent = indents[up]!;
      keep[up] = true;
    }
  });
  for (const [i, line] of lines.entries()) {
    if (!keep[i]) continue;
    let end = i + 1;
    while (end < lines.length && indents[end]! > indents[i]!) end += 1;
    const whole = /각\s?[호목]/.test(line) || !cited.slice(i + 1, end).includes(true);
    if (whole && end - i - 1 <= MAX_ITEMS) keep.fill(true, i + 1, end);
  }
  return keep;
}
