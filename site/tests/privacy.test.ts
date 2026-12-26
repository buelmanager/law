import { expect, test } from 'vitest';
import cases from '../../backend/tests/fixtures/privacy_cases.json' with { type: 'json' };
import { hasPrivate, maskPrivate, normalize } from '../src/lib/privacy.ts';

// 답변 서버(backend/law/privacy.py)와 같은 자료로 같은 결과인지 본다
test.each(cases)('$in', ({ in: text, out }) => {
  expect(maskPrivate(text)).toBe(out);
  expect(hasPrivate(text)).toBe(out !== normalize(text));
  expect(maskPrivate(out)).toBe(out); // 화면과 함수에서 두 번 가려도 같다
});

test('보이지 않는 글자를 빼고 다른 나라 숫자를 바꾼다', () => {
  expect(normalize('\u200b\u3164\u0000가\n\ufeff٠١٢𝟡Ａ\ufe0f')).toBe('가\n0129A');
});

test.each(['a', '1-', '1 ', '0-', '공 ', '@', 'a@', '1,000,'])('긴 글도 빨리 끝난다: %s', (unit) => {
  const start = performance.now();
  maskPrivate(unit.repeat(5000 / unit.length));
  expect(performance.now() - start).toBeLessThan(2000);
});
