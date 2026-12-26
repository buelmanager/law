import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
// @ts-expect-error 타입 선언이 없는 패키지
import subsetFont from 'subset-font';

test('고친 글꼴의 이름표에 원래 이름을 쓰지 않고 저작권 표시는 남긴다', async () => {
  const woff2 = fs.readFileSync(path.join(import.meta.dirname, '../src/font/lawbot-sans.woff2'));
  const font: Buffer = await subsetFont(woff2, 'a', { targetFormat: 'sfnt' });
  const has = (name: string) => font.includes(Buffer.from(name, 'utf16le').swap16());
  const names = ['LawBot Sans', 'LawBotSans', 'Wanted Lab, Inc.', 'Wanted Sans', 'WantedSans'];
  expect(names.filter(has)).toEqual(['LawBot Sans', 'LawBotSans', 'Wanted Lab, Inc.']);
});
