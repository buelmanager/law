import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SITE } from '../src/data/site.ts';
import { checkDist, DATED, outdated, releaseProblems } from '../scripts/check.ts';

const SITE_URL = 'https://site.test';
let dist: string;

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dist, file)), { recursive: true });
  fs.writeFileSync(path.join(dist, file), text);
};
const page = (address: string, body = '', name = address) =>
  `<!DOCTYPE html><html><head><title>${name}</title><meta name="description" content="${name} 설명"><link rel="canonical" href="${SITE_URL}${address}"></head><body>${body}</body></html>`;
const check = () => checkDist(dist, SITE_URL);

beforeEach(() => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'lawbot-check-'));
  write('index.html', page('/', '<a href="/story/one">글</a><a href="https://www.law.go.kr/">법제처</a><a href="tel:132">132</a>'));
  write('story/one.html', page('/story/one', '<a href="/">처음</a><img src="/og.png">'));
  write('og.png', 'x');
  write('naver4ad3.html', 'naver-site-verification: naver4ad3.html');
});
afterEach(() => fs.rmSync(dist, { recursive: true }));

test('문제가 없으면 빈 목록이다', () => {
  expect(check()).toEqual([]);
});

test('빌드 결과가 없으면 알린다', () => {
  fs.rmSync(dist, { recursive: true });
  fs.mkdirSync(dist);
  expect(check()).toEqual(['dist: 화면이 없다']);
});

test.each([
  ['실제 사연', '<b>실제</b> 사연을 모았습니다'],
  ['변호사 검토', '변호사가 직접 검토한 답'],
  ['실제 사연', '실제 상담 사연'],
  ['실제 사연', '실제 이용자의 사연'],
  ['후기', '이용 후기'],
  ['후기', '고객 후기 모음'],
  ['변호사 검토', '변호사가 검토한 답'],
  ['변호사 검토', '변호사 검토 완료'],
  ['변호사 검토', '변호사 감수를 거친 답'],
  ['변호사 검토', '변호사가 꼼꼼히 검토했습니다'],
  ['변호사 검토', '현직 변호사의 검토를 거쳤습니다'],
  ['변호사 검토', '변호사가 검토하지 않은 정보입니다. 변호사가 검토했습니다'],
  ['이용 횟수 무제한', '이용 횟수 제한 없음'],
  ['이용 횟수 무제한', '이용 횟수에 제한이 없습니다'],
  ['이용 횟수 무제한', '횟수 제한 없이 이용'],
  ['이용 횟수 무제한', '제한 없이 질문하세요'],
  ['이용 횟수 무제한', '무제한으로 질문하세요'],
  ['이모지', '안녕하세요 \u{1F600}'],
  ['이모지', '저울 \u2696\uFE0F'],
])('금지 문구: %s', (name, body) => {
  write('index.html', page('/', body));
  expect(check()).toEqual([`index.html: 금지 문구(${name})`]);
});

test('금지 문구는 메타 설명과 스크립트에서도 찾는다', () => {
  write('index.html', page('/', '', '실제 사연'));
  write('_astro/a.js', 'const t="실제 사연";');
  expect(check()).toEqual(['_astro/a.js: 금지 문구(실제 사연)', 'index.html: 금지 문구(실제 사연)']);
});

test.each([
  '대인배상 무제한 보험',
  '변호사의 검토를 받으세요',
  '변호사 검토를 받아 보세요',
  '변호사의 검토가 필요합니다',
  '변호사 검토를 권합니다',
  '변호사가 검토하지 않은 정보입니다',
  '변호사가 직접 검토한 것이 아닙니다',
  '이용 횟수에 제한이 있습니다',
  '사고 후기억이 없습니다',
  '소비자의 사용후기를 게시하는 경우', // 전자상거래법 제21조의4
  '→ ✓ ©',
])('뜻이 다른 말은 막지 않는다: %s', (body) => {
  write('index.html', page('/', body));
  expect(check()).toEqual([]);
});

test.each(['/story/none', '/story/one/', '/story/one.html', 'none', `${SITE_URL}/none`])('끊긴 내부 링크: %s', (href) => {
  write('index.html', page('/', `<a href="${href}">글</a>`));
  expect(check()).toEqual([`index.html: 끊긴 내부 링크 ${href}`]);
});

test('없는 파일을 부르는 것도 끊긴 링크다', () => {
  write('index.html', page('/', '<script src="/_astro/none.js"></script>'));
  expect(check()).toEqual(['index.html: 끊긴 내부 링크 /_astro/none.js']);
});

test.each([
  ['<form action="/api/none"></form>', '/api/none'],
  ['<img srcset="/og.png 1x, /none.png 2x">', '/none.png'],
  ['<a href="">글</a>', '(빈 주소)'],
])('폼, srcset, 빈 주소도 본다: %s', (body, shown) => {
  write('index.html', page('/', body));
  expect(check()).toEqual([`index.html: 끊긴 내부 링크 ${shown}`]);
});

test('서버 기능 주소로 보내는 폼은 지나간다', () => {
  write('index.html', page('/', '<form action="/api/contact"></form>'));
  expect(checkDist(dist, SITE_URL, ['/api/contact'])).toEqual([]);
});

test('심볼릭 링크 경로로 실행해도 검사한다', () => {
  const link = path.join(dist, 'link');
  fs.symlinkSync(path.join(import.meta.dirname, '../scripts'), link);
  const { stdout } = spawnSync(process.execPath, [path.join(link, 'check.ts')], { encoding: 'utf8' });
  expect(stdout).toMatch(/문제 \d+개/);
});

test('물음표와 # 뒤는 보지 않는다', () => {
  write('index.html', page('/', '<a href="/story/one?a=1#b">글</a><a href="#main">본문</a>'));
  expect(check()).toEqual([]);
});

test.each([
  ['텔레그램 봇 키', `${'1'.repeat(10)}:${'a'.repeat(35)}`],
  ['텔레그램 봇 키', `https://api.telegram.org/bot${'1'.repeat(10)}:${'a'.repeat(35)}/sendMessage`],
  ['Groq 키', `gsk_${'a'.repeat(52)}`],
  ['Hugging Face 토큰', `hf_${'a'.repeat(34)}`],
  ['공공데이터 인증키', 'a1'.repeat(32)],
])('비밀값 꼴: %s는 값을 보여 주지 않고 알린다', (name, secret) => {
  write('_astro/a.js', `const k="${secret}";`);
  expect(check()).toEqual([`_astro/a.js: 비밀값으로 보이는 글자(${name})`]);
});

test('제목, 설명, canonical이 없거나 겹치면 알린다', () => {
  write('story/one.html', page('/', '', '/'));
  write('story/two.html', '<!DOCTYPE html><html><head></head><body></body></html>');
  expect(check()).toEqual([
    'story/one.html: 제목이 index.html과 겹친다',
    'story/one.html: 설명이 index.html과 겹친다',
    'story/one.html: canonical이 index.html과 겹친다',
    'story/one.html: canonical이 자기 주소가 아니다',
    'story/two.html: 제목이 0개다',
    'story/two.html: 설명이 0개다',
    'story/two.html: canonical이 0개다',
  ]);
});

test('404 화면에는 canonical이 없어도 된다', () => {
  write('404.html', page('/404', '', '없는 화면').replace(/<link[^>]*>/, ''));
  expect(check()).toEqual([]);
});

test.each(['<script src="https://t1.daumcdn.net/kas/static/ba.min.js"></script>', '<ins class="kakao_ad_area"></ins>'])(
  '광고는 첫 화면, 사연, 블로그에만 둘 수 있다: %s',
  (ad) => {
    write('story.html', page('/story', ad));
    write('story/one.html', page('/story/one', ad));
    write('blog/one.html', page('/blog/one', ad));
    expect(check()).toEqual([]);
    write('index.html', page('/', ad));
    expect(check()).toEqual([]);
    write('contact.html', page('/contact', ad));
    write('guide/one.html', page('/guide/one', ad));
    write('storybook.html', page('/storybook', ad));
    expect(check()).toEqual(['contact.html: 광고 코드가 있다', 'guide/one.html: 광고 코드가 있다', 'storybook.html: 광고 코드가 있다']);
  },
);

test('글 쓰는 칸이 있는 화면에는 광고를 두지 못한다', () => {
  write('index.html', page('/', '<textarea id="question"></textarea><ins class="kakao_ad_area"></ins>'));
  expect(check()).toEqual(['index.html: 글 쓰는 칸과 광고가 함께 있다']);
});

describe('--release: 공개해도 되는 빌드인가', () => {
  type Release = Parameters<typeof releaseProblems>[1];
  const site: Release['site'] = { contactRetention: '6개월', privacyOfficer: { name: '책임자', email: 'privacy@site.test' } };
  const release = (askPassed?: string, more: Partial<Release> = {}) => releaseProblems(dist, { askPassed, site, records: {}, today: '2027-01-10', ...more });

  test('직접 질문을 끈 빌드는 통과한다', () => {
    write('ask.html', page('/ask', '물어볼 곳'));
    expect(release()).toEqual([]);
  });

  test('직접 질문이 들어 있으면 합격했다고 따로 적어야 한다', () => {
    write('ask.html', page('/ask', '<form><textarea id="question"></textarea></form>'));
    const blocked = ['ask.html: 직접 질문이 켜져 있다. 답변 시험에 합격한 뒤에만 ASK_PASSED=yes를 적어 공개한다'];
    expect(release()).toEqual(blocked);
    expect(release('true')).toEqual(blocked);
    expect(release('yes')).toEqual([]);
  });

  test.each<[string, Partial<Release['site']>]>([
    ['문의를 언제 지울지(contactRetention) 정하지 않았다', { contactRetention: null }],
    ['문의를 언제 지울지(contactRetention) 정하지 않았다', { contactRetention: ' ' }],
    ['개인정보 책임자와 메일(privacyOfficer)을 정하지 않았다', { privacyOfficer: null }],
    ['개인정보 책임자와 메일(privacyOfficer)을 정하지 않았다', { privacyOfficer: { name: '책임자', email: '' } }],
    ['개인정보 책임자와 메일(privacyOfficer)을 정하지 않았다', { privacyOfficer: { name: ' ', email: 'privacy@site.test' } }],
  ])('사용자가 정할 값이 비어 있으면 막는다: %s %j', (problem, empty) => {
    expect(release(undefined, { site: { ...site, ...empty } })).toEqual([`src/data/site.ts: ${problem}`]);
  });

  test('날짜가 지나면 바로 고쳐야 하는 글이 있으면 막는다', () => {
    const records = Object.fromEntries(DATED.map((name) => [name, fs.readFileSync(path.join(import.meta.dirname, '..', name), 'utf8')]));
    expect(release(undefined, { records, today: '2027-05-31' })).toEqual([]);
    expect(release(undefined, { records, today: '2027-06-01' })).toEqual([
      'docs/guide-review.md: 2027년 5월 31일이 지났다. home-in-auction의 글을 고치고 표도 고친다',
      'docs/blog-corrections.md: 2027년 5월 31일이 지났다. jeonse-fraud-prevention의 글을 고치고 표도 고친다',
    ]);
    expect(outdated('## 날짜가 박힌 말\n\n| 2027년 1월 2일 | a | 이날이 지나면 바로 내린다 |\n| 2026년 1월 2일 | b | 뺄 수 있다 |\n\n## 다른 표\n\n| 2026년 1월 2일 | c | 이날이 지나면 바로 |', '2027-01-10')).toHaveLength(1);
  });

  /** 이 폴더의 사본에서 명령을 돌린다. change로 site.ts를 고친다. */
  const command = (args: string[], env: Record<string, string> = {}, change = (text: string) => text) => {
    const root = path.join(import.meta.dirname, '..');
    const copy = path.join(dist, 'copy/site');
    for (const dir of ['scripts', 'docs', 'api']) fs.cpSync(path.join(root, dir), path.join(copy, dir), { recursive: true });
    fs.cpSync(path.join(root, '../corpus/meta.json'), path.join(copy, '../corpus/meta.json'));
    fs.mkdirSync(path.join(copy, 'src/data'), { recursive: true });
    fs.writeFileSync(path.join(copy, 'src/data/site.ts'), change(fs.readFileSync(path.join(root, 'src/data/site.ts'), 'utf8')));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(copy, 'node_modules'));
    fs.mkdirSync(path.join(copy, 'dist'));
    fs.writeFileSync(path.join(copy, 'dist/index.html'), page('/').replaceAll(SITE_URL, SITE.url));
    const { VERCEL_ENV: _, ...rest } = process.env;
    return spawnSync(process.execPath, ['scripts/check.ts', ...args], { cwd: copy, env: { ...rest, ...env }, encoding: 'utf8' });
  };
  const noOfficer = (text: string) => text.replace(/privacyOfficer: \{ name: .*\},/, 'privacyOfficer: null,');
  const blocked = 'src/data/site.ts: 개인정보 책임자와 메일(privacyOfficer)을 정하지 않았다';

  test('문제가 없으면 0, 있으면 1로 끝난다', () => {
    expect(command(['--release'])).toMatchObject({ status: 0, stdout: '문제 0개(공개 검사까지)\n' });
    fs.rmSync(path.join(dist, 'copy'), { recursive: true });
    expect(command(['--release'], {}, noOfficer)).toMatchObject({ status: 1, stdout: `${blocked}\n문제 1개(공개 검사까지)\n` });
  });

  test('Vercel에서는 미리보기라고 분명히 알 때만 공개 검사를 건너뛴다', () => {
    expect(command(['--vercel'], { VERCEL_ENV: 'preview' }, noOfficer)).toMatchObject({ status: 0, stdout: '문제 0개\n' });
    // 값을 알 수 없으면(시스템 환경 변수를 꺼 둔 프로젝트) 공개로 본다
    for (const env of [{ VERCEL_ENV: 'production' }, {}]) {
      fs.rmSync(path.join(dist, 'copy'), { recursive: true });
      expect(command(['--vercel'], env as Record<string, string>, noOfficer)).toMatchObject({ status: 1, stdout: expect.stringContaining(blocked) });
    }
  });

  test('Vercel이 이 검사를 하고, 어긋나면 빌드가 멈춘다', () => {
    const read = (file: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8'));
    expect(read('vercel.json').buildCommand).toBe('pnpm run vercel-build');
    expect(read('package.json').scripts['vercel-build']).toBe('pnpm build && node scripts/check.ts --vercel');
  });
});
