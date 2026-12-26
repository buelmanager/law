// 빌드 결과를 검사한다. 문제가 있으면 1로 끝난다.
//   node scripts/check.ts             화면만 본다
//   node scripts/check.ts --release   공개해도 되는 빌드인지까지 본다(직접 질문, 개인정보 안내의 빈 값, 지난 날짜)
//   node scripts/check.ts --vercel    Vercel의 빌드에서. 미리보기라고 분명히 알 때만 화면만 보고, 아니면 --release와 같다
import fs from 'node:fs';
import path from 'node:path';
import { parse, type HTMLElement } from 'node-html-parser';
import { SITE } from '../src/data/site.ts';

const BINARY = /\.(woff2?|png|jpe?g|webp|avif|gif|ico)$/;
/** 검색 도구가 주인을 확인하는 파일. 이름만 html이고 화면이 아니다. */
const VERIFICATION = /^(naver|google)[\da-f]+\.html$/;
const NOT_FOUND = '404.html';
/** "날짜가 박힌 말" 표가 있는 문서 */
export const DATED = ['docs/guide-review.md', 'docs/blog-corrections.md'];
/** 광고 스크립트는 같은 화면의 글을 읽을 수 있다. 첫 화면, 사연, 블로그에만 두고, 글 쓰는 칸과 함께 두지 않는다. */
const AD = /daumcdn\.net|kakao_ad_area/;
const AD_PAGES = /^(index\.html$|(story|blog)(\/|\.html$))/;
const WRITABLE = 'input, textarea, select, [contenteditable]';

/** "검토를 받으세요", "검토가 필요합니다", "검토하지 않은", "검토한 것이 아닙니다"처럼 검토했다는 뜻이 아닌 말 */
const NOT_REVIEWED =
  /[을를은는이가도]?\s?((꼭|먼저|한번)\s)?(받(으[세시면]|아\s?보|을|기|지|는\s?(것|게|편))|없|필요|권[하합할장]|거치지|하지\s?[않못])|한\s[가-힣]+\s아[니닙닌]/;

const BANNED: [string, RegExp][] = [
  ['실제 사연', /실제\s?([가-힣]+\s){0,2}사연/],
  // 붙여 쓴 "사용후기"는 전자상거래법의 말이라 막지 않는다
  ['후기', /(이용|이용자|사용자|고객|의뢰인|상담|실제)들?의?\s?후기|사용\s후기/],
  [
    '변호사 검토',
    new RegExp(`변호사(들|님)?([이가]\\s?([가-힣]+(?<!지)\\s){0,3}|의?\\s?)(검토|감수|검수)(?!${NOT_REVIEWED.source})`),
  ],
  [
    '이용 횟수 무제한',
    /(이용|사용|질문|상담|횟수|건수)(은|는|이|가|에|에는|에도)?\s?(무제한|제한[이은도]?\s?없)|(무제한(으로)?|제한\s?없이)\s?(이용|사용|질문|상담|무료|물어)/,
  ],
  ['이모지', /\p{Emoji_Presentation}|\uFE0F/u],
];

const SECRETS: [string, RegExp][] = [
  ['텔레그램 봇 키', /(?<!\d)\d{8,10}:[\w-]{35}/],
  ['Groq 키', /\bgsk_\w{20,}/],
  ['Hugging Face 토큰', /\bhf_[A-Za-z\d]{30,}/],
  ['GitHub 토큰', /\b(gh[pousr]_[A-Za-z\d]{30,}|github_pat_\w{30,})/],
  ['sk- 키', /\bsk-[\w-]{20,}/],
  ['Google API 키', /\bAIza[\w-]{35}/],
  ['AWS 키', /\bAKIA[A-Z\d]{16}\b/],
  ['JWT', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\./],
  ['개인 키', /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ['공공데이터 인증키', /\b[\da-f]{64}\b/],
];

const oneLine = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
const attrs = (root: HTMLElement, selector: string, name: string) =>
  root.querySelectorAll(selector).map((el) => el.getAttribute(name) ?? '');

/** 찾은 문제를 "파일: 내용"으로 돌려준다. 비밀값은 종류만 적는다. functions는 화면이 아닌데 부를 수 있는 주소다. */
export function checkDist(dist: string, siteUrl: string, functions: string[] = []): string[] {
  if (!fs.existsSync(dist)) return ['dist: 화면이 없다'];
  const files = fs
    .readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => path.relative(dist, path.join(entry.parentPath, entry.name)))
    .sort();
  const pages = files.filter((file) => file.endsWith('.html') && !VERIFICATION.test(file));
  if (pages.length === 0) return ['dist: 화면이 없다'];

  const problems: string[] = [];
  const urlOf = (file: string) => new URL(file.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, ''), siteUrl);
  const reachable = new Set([
    ...functions,
    ...pages.map((file) => urlOf(file).pathname),
    ...files.filter((file) => !file.endsWith('.html')).map((file) => new URL(file, siteUrl).pathname),
  ]);
  const seen = { 제목: new Map<string, string>(), 설명: new Map<string, string>(), canonical: new Map<string, string>() };

  for (const file of files) {
    if (BINARY.test(file)) continue;
    const raw = fs.readFileSync(path.join(dist, file), 'utf8');
    const root = pages.includes(file) ? parse(raw) : undefined;

    // 태그로 나뉜 말과 속성에 든 말을 모두 본다
    const text = oneLine(root ? `${raw}\n${root.text}` : raw);
    for (const [name, pattern] of BANNED) if (pattern.test(text)) problems.push(`${file}: 금지 문구(${name})`);
    for (const [name, pattern] of SECRETS) if (pattern.test(raw)) problems.push(`${file}: 비밀값으로 보이는 글자(${name})`);
    if (!root) continue;
    if (AD.test(raw) && !AD_PAGES.test(file)) problems.push(`${file}: 광고 코드가 있다`);
    if (AD.test(raw) && root.querySelector(WRITABLE)) problems.push(`${file}: 글 쓰는 칸과 광고가 함께 있다`);

    const links = [
      ...attrs(root, 'a[href], link[href]', 'href'),
      ...attrs(root, '[src]', 'src'),
      ...attrs(root, 'form[action]', 'action'),
      ...attrs(root, '[srcset]', 'srcset').flatMap((set) => set.split(/,\s+/).map((item) => item.trim().split(/\s/)[0]!)),
    ];
    for (const href of links) {
      if (!isReachable(href, file)) problems.push(`${file}: 끊긴 내부 링크 ${href || '(빈 주소)'}`);
    }

    const canonicals = attrs(root, 'link[rel="canonical"]', 'href');
    checkUnique('제목', file, root.querySelectorAll('head title').map((el) => oneLine(el.text)));
    checkUnique('설명', file, attrs(root, 'meta[name="description"]', 'content').map(oneLine));
    if (file !== NOT_FOUND || canonicals.length > 0) checkUnique('canonical', file, canonicals);
    if (canonicals[0] && canonicals[0] !== urlOf(file).href) problems.push(`${file}: canonical이 자기 주소가 아니다`);
  }
  return problems;

  function isReachable(href: string, file: string): boolean {
    if (href === '' || !URL.canParse(href, urlOf(file).href)) return false;
    const url = new URL(href, urlOf(file));
    if (url.origin !== new URL(siteUrl).origin) return true;
    return reachable.has(url.pathname);
  }

  function checkUnique(name: keyof typeof seen, file: string, values: string[]): void {
    const found = values.filter((value) => value !== '');
    if (found.length !== 1) problems.push(`${file}: ${name}이 ${found.length}개다`);
    const value = found[0];
    if (value === undefined) return;
    const other = seen[name].get(value);
    if (other === undefined) seen[name].set(value, file);
    else problems.push(`${file}: ${name}이 ${other}과 겹친다`);
  }
}

interface Release {
  askPassed?: string;
  /** 사용자가 정하는 값(src/data/site.ts) */
  site: Pick<typeof SITE, 'contactRetention' | 'privacyOfficer'>;
  /** 날짜가 박힌 글의 표가 있는 문서. 이름 → 내용 */
  records: Record<string, string>;
  /** 한국의 오늘. 2027-06-01 */
  today: string;
}

/** 공개하면 안 되는 까닭. 환경 변수가 아니라 만든 화면을 보고 직접 질문이 켜졌는지 안다. */
export function releaseProblems(dist: string, { askPassed, site, records, today }: Release): string[] {
  const problems: string[] = [];
  const ask = path.join(dist, 'ask.html');
  if (fs.existsSync(ask) && parse(fs.readFileSync(ask, 'utf8')).querySelector('#question') && askPassed !== 'yes') {
    problems.push('ask.html: 직접 질문이 켜져 있다. 답변 시험에 합격한 뒤에만 ASK_PASSED=yes를 적어 공개한다');
  }
  const { contactRetention, privacyOfficer } = site;
  if (!contactRetention?.trim()) problems.push('src/data/site.ts: 문의를 언제 지울지(contactRetention) 정하지 않았다');
  if (!privacyOfficer?.name.trim() || !privacyOfficer.email.trim()) problems.push('src/data/site.ts: 개인정보 책임자와 메일(privacyOfficer)을 정하지 않았다');
  for (const [name, text] of Object.entries(records)) problems.push(...outdated(text, today).map((row) => `${name}: ${row}`));
  return problems;
}

/** "날짜가 박힌 말" 표에서 "이날이 지나면 바로" 고친다고 적은 줄 가운데 날짜가 지난 것 */
export function outdated(record: string, today: string): string[] {
  const table = record.split('## 날짜가 박힌 말')[1]?.split('\n## ')[0] ?? '';
  return [...table.matchAll(/^\| (\d{4})년 (\d+)월 (\d+)일 \| ([^|]+) \|.*이날이 지나면 바로.*$/gm)]
    .filter(([, year, month, day]) => `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}` < today)
    .map(([, year, month, day, slugs]) => `${year}년 ${month}월 ${day}일이 지났다. ${slugs}의 글을 고치고 표도 고친다`);
}

/** api/contact.ts → /api/contact */
function functionPaths(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' });
  return files.filter((file) => file.endsWith('.ts')).map((file) => `/api/${file.replace(/\.ts$/, '')}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename) {
  const root = path.join(import.meta.dirname, '..');
  const dist = path.join(root, 'dist');
  const problems = checkDist(dist, SITE.url, functionPaths(path.join(root, 'api')));
  // 시스템 환경 변수를 꺼 둔 프로젝트에는 VERCEL_ENV가 없다. 모르면 공개로 본다.
  const release = process.argv.includes('--release') || (process.argv.includes('--vercel') && process.env.VERCEL_ENV !== 'preview');
  if (release) {
    const records = Object.fromEntries(DATED.map((name) => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
    problems.push(...releaseProblems(dist, { askPassed: process.env.ASK_PASSED, site: SITE, records, today }));
  }
  for (const problem of problems) console.log(problem);
  console.log(`문제 ${problems.length}개${release ? '(공개 검사까지)' : ''}`);
  if (problems.length > 0) process.exitCode = 1;
}
