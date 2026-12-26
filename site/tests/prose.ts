// 안내와 블로그 글을 함께 재는 규칙
import { expect } from 'vitest';
import { getSource } from '../src/lib/laws.ts';

const squeeze = (text: string) => text.replace(/\s+/g, '');
const AMOUNT = /(\d[\d,.]*(?:[천백십만억]+\d*)*)\s*(영업일|개월|일|년|%|원|시간|시(?!간)|명|주(?!차)|배|회|기(?!준)|급)/g;
/** 글의 수를 조문이 적는 꼴로 바꿔 찾는다: 50% = 100분의 50 = 20분의 1, 6개월 = 6월 */
export function hasAmount(text: string, number: string, unit: string): boolean {
  // 호 번호("  1. 8시간")가 뒤의 수에 붙지 않게 뗀다
  const body = squeeze(text.replace(/^\s+\d+(의\d+)?\./gm, '\n'));
  const has = (word: string) => new RegExp(`(?<![\\d.천백십만억])${word.replaceAll('.', '\\.')}`).test(body);
  if (unit === '%') {
    const parts = [
      ...[...body.matchAll(/(\d+)분의(\d+)/g)].map(([, whole, part]) => (Number(part) / Number(whole)) * 100),
      ...[...body.matchAll(/(\d+)\/(\d+)/g)].map(([, part, whole]) => (Number(part) / Number(whole)) * 100),
    ];
    return has(`${number}퍼센트`) || parts.includes(Number(number));
  }
  return has(number + unit) || (unit === '개월' && (has(`${number}월내`) || has(`${number}월이`)));
}
/** 부칙의 "공포 후 1년"처럼 셈해서 적은 날짜는 조문에 그대로 없다. 검토 기록의 날짜 표에 셈을 적는다. */
export const DATE = /\d{4}년 \d{1,2}월 \d{1,2}일/g;
export const missing = (text: string, sources: string[]) =>
  [...text.replace(DATE, '').matchAll(AMOUNT)]
    .filter(([, number, unit]) => !sources.some((id) => hasAmount(getSource(id).text, number!, unit!)))
    .map(([amount]) => `${amount} ← ${text}`);

/** 쓰지 않기로 한 말이 있으면 실패한다 */
export function expectPlain(text: string): void {
  expect(text.match(/당신은|귀하|승소|무조건|반드시 받|이길|이깁니다|소송하세요|변호사가 (검토|감수)|실제 사연|무제한/g)).toBeNull();
  // 숫자로 적지 않은 기간은 위의 숫자 시험을 빠져나간다
  expect(text.match(/(^|\s)(한|두|세|석|네|넉|다섯|여섯) (달|해|주|주일)(?=[\s간을이에치.])|보름|반년/gm)).toBeNull();
  // 단위가 없는 세 자리 이상의 수는 전화번호로 읽힌다
  expect(text.replace(DATE, '').match(/(?<![\d,.])\d{3,4}(?![\d,.]|\s*(일|개월|년|%|원|시간|명|만|천))/g)?.filter((n) => !['1350', '132', '1372'].includes(n)) ?? []).toEqual([]);
  expect(text).not.toMatch(/\p{Emoji_Presentation}/u);
}
