import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { excerptLines } from '../src/lib/excerpt.ts';
import type { Guide, P } from '../src/lib/guide.ts';
import { getSource } from '../src/lib/laws.ts';
import { findQuote } from '../src/lib/quote.ts';

const DIR = path.join(import.meta.dirname, '../src/content/guides');
const guides = fs
  .readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file): Guide => JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')));
const kept = (id: string, ...quotes: string[]) => {
  const { text } = getSource(id);
  const keep = excerptLines(text, quotes);
  return text.split('\n').filter((_, i) => keep[i]).map((line) => line.trim().slice(0, 3));
};

test('각 호나 각 목을 하나도 인용하지 않았으면 모두 싣는다', () => {
  expect(kept('민법 제168조', '소멸시효는 다음 각호의 사유로 인하여')).toEqual(['소멸시', '1. ', '2. ', '3. ']);
  expect(kept('방문판매 등에 관한 법률 제8조', '방문판매자등의 주소를 안 날 또는 알 수 있었던 날부터 14일')).toEqual([
    '① 방', '1. ', '2. ', '가. ', '나. ', '다. ', '3. ', '4. ',
  ]);
  // 거절 사유 아홉 호와 그 안의 목까지
  expect(kept('주택임대차보호법 제6조의3', '다음 각 호의 어느 하나에 해당하는 경우에는 그러하지 아니하다')).toHaveLength(13);
});

test('싣는 줄이 "각 호"나 "각 목"을 가리키면 하나만 인용했어도 모두 싣는다', () => {
  // 단서의 예외 셋 가운데 하나
  expect(kept('근로기준법 제26조', '근로자가 계속 근로한 기간이 3개월 미만인 경우')).toEqual(['사용자', '1. ', '2. ', '3. ']);
  // "요건을 모두 갖추어야" 하는 넷 가운데 하나
  expect(kept('전세사기피해자 지원 및 주거안정에 관한 특별법 제3조', '임차인의 임차보증금이 5억원 이하일 것').filter((head) => /^\d/.test(head))).toEqual(['1. ', '2. ', '3. ', '4. ']);
  expect(kept('주택임대차보호법 제6조의3', '임차인이 2기의 차임액에 해당하는 금액에 이르도록')).toHaveLength(13);
});

test('딸린 줄이 스무 줄을 넘으면 인용한 호와 그것을 이끄는 줄만 남긴다', () => {
  expect(kept('도로교통법 제93조', '제44조제1항을 위반하여 술에 취한 상태에서')).toEqual(['① 시', '1. ']);
  expect(kept('도로교통법 제93조', '운전면허를 취소하거나 1년 이내의 범위에서')).toEqual(['① 시']);
});

test('모든 결과에서 인용한 줄에 딸린 호·목이 통째로 빠지지 않는다', () => {
  const missing = new Set<string>();
  let checked = 0;
  for (const { results } of guides)
    for (const { conclusion, steps, deadlines } of results) {
      const items: P[] = [...conclusion, ...steps.flatMap(({ body, more = [] }) => [...body, ...more]), ...deadlines.flatMap(({ body }) => body)];
      const quotes = Map.groupBy(items.flatMap(({ cites }) => cites), ({ source }) => source);
      for (const [id, cites] of quotes) {
        const { text } = getSource(id);
        const lines = text.split('\n');
        const depth = (i: number) => lines[i]!.search(/\S|$/);
        const keep = excerptLines(text, cites.map(({ quote }) => quote));
        // 인용한 구절이 시작하는 줄
        for (const { quote } of cites) {
          const at = text.slice(0, findQuote(text, quote)![0] + 1).split('\n').length - 1;
          expect(keep[at], `${id} ${quote}`).toBe(true);
          if (at + 1 >= lines.length || depth(at + 1) <= depth(at)) continue;
          checked += 1;
          if (!keep.some((yes, i) => yes && i > at && depth(i) > depth(at) && lines.slice(at + 1, i).every((_, j) => depth(at + 1 + j) > depth(at)))) missing.add(id);
        }
      }
    }
  expect(checked).toBeGreaterThan(100);
  expect([...missing]).toEqual(['도로교통법 제93조']);
});
