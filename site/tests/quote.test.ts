import { expect, test } from 'vitest';
import { findQuote } from '../src/lib/quote.ts';

const cut = (text: string, quote: string) => text.slice(...(findQuote(text, quote) ?? [0, 0]));

test('구절의 자리를 돌려준다. 공백은 무시하고, 수를 자른 앞자리는 건너뛴다', () => {
  expect(cut('가. 퇴직금을\n 지급하여야 한다.', '퇴직금을 지급하여야한다')).toBe('퇴직금을\n 지급하여야 한다');
  const text = '110일 이내에 신청한 사람과 10일 이내에 신청한 사람';
  expect(findQuote(text, '10일 이내에 신청한 사람')).toEqual([text.indexOf(' 10일') + 1, text.length]);
  expect(findQuote(text, '없는 구절')).toBeUndefined();
});
