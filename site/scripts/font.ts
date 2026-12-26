// 화면에 쓰는 글자만 남긴 Wanted Sans를 만든다. 빌드와 개발 서버를 시작하기 전에 돈다.
// 원래 글꼴의 CSS가 "Wanted Sans"를 예약 이름으로 적고 있어, 고친 글꼴의 이름을 LawBot Sans로 바꾼다.
// 라이선스(OFL 1.1)는 public/fonts/wanted-sans-OFL.txt로 함께 내보낸다.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
// @ts-expect-error 타입 선언이 없는 패키지
import subsetFont from 'subset-font';

const MAX_KB = 150;
const src = path.join(import.meta.dirname, '../src');
const out = path.join(src, 'font/lawbot-sans.woff2');

const ASCII = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)).join('');
/** 소스에 &middot;처럼 이름으로 적혀 있어도 빠지지 않게 넣는 기호 */
const SYMBOLS = '\u00a0·…–—‘’“”「」『』‹›«»←↑→↓×÷°±~※○●✓';

const files = fs
  .readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(astro|ts|json|css|md)$/.test(file) && !path.basename(file).startsWith('.'))
  .map((file) => path.join(src, file));
// 근거로 여는 조문, 판례, 해석례의 글자까지 넣는다
files.push(...['articles.json', 'cases.json'].map((name) => path.join(src, '../../corpus', name)));
const text = files.map((file) => fs.readFileSync(file, 'utf8').normalize('NFC')).join('');
const chars = [...new Set(ASCII + SYMBOLS + text)].sort().join('');

const font = fs.readFileSync(
  createRequire(import.meta.url).resolve('wanted-sans/fonts/webfonts/variable/complete/woff2/WantedSansVariable.woff2'),
);
const renamed: Buffer = await subsetFont(font, chars, {
  targetFormat: 'sfnt',
  variationAxes: { wght: { min: 400, max: 800 } },
});
// 두 이름의 글자 수가 같아 이름표의 글자만 덮어쓴다. 저작권 표시(Wanted Lab, Inc.)는 그대로 남는다.
const utf16be = (name: string) => Buffer.from(name, 'utf16le').swap16();
for (const name of ['Wanted Sans', 'WantedSans']) {
  const to = utf16be(name.replace('Wanted', 'LawBot'));
  for (let at = renamed.indexOf(utf16be(name)); at !== -1; at = renamed.indexOf(utf16be(name), at)) to.copy(renamed, at);
}
// 바뀐 이름표로 표 전체를 다시 묶는다
const subset: Buffer = await subsetFont(renamed, chars, { targetFormat: 'woff2' });

const kb = subset.length / 1024;
console.log(`글꼴: ${chars.length}자, ${kb.toFixed(1)}KB`);
if (kb > MAX_KB) throw new Error(`글꼴이 ${MAX_KB}KB를 넘는다`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, subset);
