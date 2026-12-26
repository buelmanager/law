import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { retentionText } from '../src/lib/notice.ts';

test('정한 값은 그대로, 정하지 않은 값은 빈칸이나 지어낸 값 없이 말한다', () => {
  expect(retentionText('6개월')).toBe('텔레그램 방에 온 문의는 답장을 마치면 지우고, 늦어도 6개월 안에 지웁니다. 그 밖의 곳에는 따로 저장하지 않습니다.');
  expect(retentionText(null)).toContain('아직 정하지 않았습니다');
});

test('개인정보 안내가 이 문장을 쓴다', () => {
  const page = fs.readFileSync(path.join(import.meta.dirname, '../src/pages/privacy.astro'), 'utf8');
  expect(page).toContain('retentionText(SITE.contactRetention)');
});
