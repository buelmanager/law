import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'node-html-parser';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import guide from '../../src/content/guides/severance-pay-unpaid.json' with { type: 'json' };
import { SITE } from '../../src/data/site.ts';
import { getArticle } from '../../src/lib/laws.ts';
import { launch, serveSite } from './harness.ts';

// 공개할 때와 같은 꼴(vercel.json의 규칙과 api/의 함수)로 처음부터 끝까지 가 본다
const SITE_URL = SITE.url;
const SITE_DIR = path.join(import.meta.dirname, '../..');
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const VERIFICATION = fs.readdirSync(path.join(SITE_DIR, 'public')).filter((file) => /^(naver|google)[\da-f]+\.html$|^[\da-f-]{36}\.txt$/.test(file));
const AD_SCRIPT = 'https://t1.daumcdn.net/kas/static/ba.min.js';
vi.setConfig({ testTimeout: 60_000 });

type Site = Awaited<ReturnType<typeof serveSite>>;
let browser: Browser;
/** 첫 공개의 모습: 직접 질문이 없고 광고가 있다 */
let off: Site;
/** 직접 질문을 켠 모습 */
let on: Site;
let context: BrowserContext;
let page: Page;
/** 화면이 낸 오류와 보안 규칙에 막힌 것 */
let wrong: string[];

beforeAll(async () => {
  browser = await launch();
  off = await serveSite();
  on = await serveSite({ PUBLIC_ASK: 'on' });
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await off?.stop();
  await on?.stop();
}, 60_000);
afterEach(() => context?.close());

async function open(site: Site, address: string, viewport = PHONE) {
  context = await browser.newContext({ viewport });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  wrong = [];
  page.on('pageerror', (error) => wrong.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && wrong.push(message.text()));
  await page.route(AD_SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: fakeAd }));
  await page.goto(site.url + address);
}
/** 광고 스크립트처럼 자리를 채운다 */
const fakeAd = `
  for (const ins of document.querySelectorAll('ins.kakao_ad_area')) {
    const { adWidth, adHeight } = ins.dataset;
    ins.style.cssText = 'display:inline-block;width:' + adWidth + 'px;height:' + adHeight + 'px;background:#c9d1d4';
  }`;
const get = (site: Site, address: string) => fetch(site.url + address, { redirect: 'manual' });
/** 이동을 끝까지 따라간다. 이동은 모두 308이어야 한다. */
async function follow(site: Site, address: string) {
  const hops: string[] = [];
  let response = await get(site, address);
  while (response.headers.has('location') && hops.length < 5) {
    expect(response.status, address).toBe(308);
    hops.push(response.headers.get('location')!);
    response = await get(site, hops.at(-1)!);
  }
  return { status: response.status, hops, text: await response.text() };
}
const htmlFiles = (site: Site) => fs.readdirSync(site.outDir, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.html') && !VERIFICATION.includes(file));
const addressOf = (file: string) => `/${file.replace(/\.html$/, '')}`.replace(/^\/index$/, '/');
const button = (name: string) => page.getByRole('button', { name, exact: true });

describe('검색 유입', () => {
  const sitemap = async (site: Site) => {
    const response = await get(site, '/sitemap.xml');
    expect([response.status, response.headers.get('content-type')]).toEqual([200, expect.stringContaining('xml')]);
    const locs = parse(await response.text()).querySelectorAll('urlset > url > loc').map((el) => el.text);
    return locs.map((loc) => {
      expect(new URL(loc).origin).toBe(SITE_URL);
      return loc.slice(SITE_URL.length);
    });
  };

  test('사이트맵에 만든 화면이 빠짐없이 있고, 모두 이동 없이 열린다', async () => {
    const listed = await sitemap(off);
    // 직접 질문을 끄면 /ask는 옛 주소를 받는 자리일 뿐이다
    expect(listed.toSorted()).toEqual(htmlFiles(off).map(addressOf).filter((address) => !['/404', '/ask'].includes(address)).toSorted());
    const status = await Promise.all(listed.map(async (address) => [address, (await get(off, address)).status]));
    expect(status.filter(([, code]) => code !== 200)).toEqual([]);
  });

  test('직접 질문을 켜면 /ask도 사이트맵에 있다', async () => {
    expect(await sitemap(on)).toContain('/ask');
  });

  test('robots.txt가 사이트맵의 주소를 알린다', async () => {
    const response = await get(off, '/robots.txt');
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  });

  test('검색 도구의 인증 파일 4개가 지금 사이트처럼 열리고, 첫 화면에 인증 태그가 있다', async () => {
    expect(VERIFICATION).toHaveLength(4);
    for (const file of VERIFICATION) {
      const content = fs.readFileSync(path.join(SITE_DIR, 'public', file), 'utf8');
      expect(content, file).toBe(fs.readFileSync(path.join(SITE_DIR, '../web', file), 'utf8'));
      // 옛 사이트도 cleanUrls라 .html을 떼는 이동(308)이 한 번 있었다
      const { status, hops, text } = await follow(off, `/${file}`);
      expect([status, hops, text], file).toEqual([200, file.endsWith('.html') ? [`/${file.slice(0, -5)}`] : [], content]);
    }
    const home = parse(await (await get(off, '/')).text());
    for (const name of ['naver-site-verification', 'google-site-verification']) expect(home.querySelector(`meta[name="${name}"]`)?.getAttribute('content')).toBeTruthy();
  });

  test('글을 나누면 1200x630 그림이 함께 나온다', async () => {
    const image = parse(await (await get(off, `/guide/${guide.slug}`)).text()).querySelector('meta[property="og:image"]')?.getAttribute('content');
    expect(image).toBe(`${SITE_URL}/og.png`);
    const png = Buffer.from(await (await get(off, '/og.png')).arrayBuffer());
    expect([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(['PNG', 1200, 630]);
    expect(png.length).toBeLessThan(200_000);
  });

  test('홈 화면에 둘 때 쓰는 이름과 그림이 있다', async () => {
    const link = parse(await (await get(off, '/')).text()).querySelector('link[rel="manifest"]')!.getAttribute('href')!;
    const manifest = await (await get(off, link)).json();
    expect(manifest).toMatchObject({ name: 'LawBot', start_url: '/', lang: 'ko' });
    for (const { src } of manifest.icons) expect((await get(off, src)).status, src).toBe(200);
  });
});

describe('옛 사이트에서 열리던 주소', () => {
  test.each([
    ['/chat', '/ask'],
    ['/chat/', '/ask'],
    ['/chat.html', '/ask'],
    ['/chat.html?source=pwa', '/ask?source=pwa'], // 홈 화면에 둔 옛 앱
    ['/chat?category=labor', '/ask?category=labor'],
    ['/contact.html', '/contact'],
    ['/story/', '/story'],
    ['/story/?category=labor', '/story?category=labor'],
    ['/story/index.html', '/story'],
    ['/story/index.html?category=housing', '/story?category=housing'],
    ['/story/index', '/story'],
    ['/story/labor/severance-pay-one-year.html', '/story?category=labor'],
    ['/story/housing/key-money', '/story?category=housing'],
    ['/blog/', '/blog'],
    ['/blog/index.html', '/blog'],
    ['/blog/index', '/blog'],
    ['/index.html', '/'],
    ['/og-image.svg', '/og.png'],
    ['/icons/icon.svg', '/favicon.svg'],
  ])('%s → %s', async (from, to) => {
    const { status, hops } = await follow(off, from);
    expect([status, hops.at(-1)]).toEqual([200, to]);
  });

  test('옛 사이트맵의 주소가 모두 새 화면으로 간다', async () => {
    const old = fs.readFileSync(path.join(SITE_DIR, '../web/sitemap.xml'), 'utf8');
    const locs = [...old.matchAll(/<loc>(.+?)<\/loc>/g)].map(([, loc]) => new URL(loc!));
    expect(locs.length).toBeGreaterThan(10);
    for (const { origin, pathname, search } of locs) {
      expect(origin).toBe(SITE_URL);
      expect((await follow(off, pathname + search)).status, pathname).toBe(200);
    }
  });

  test('없는 주소는 404로 답하고 갈 곳을 알려 준다', async () => {
    const response = await get(off, '/none');
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('없는 주소입니다');
  });
});

describe('응답 머리말', () => {
  test('화면은 늘 새로 확인하고, 이름에 해시가 붙은 파일만 오래 둔다', async () => {
    for (const address of ['/', '/story', '/blog', '/contact', '/privacy', '/ask', `/guide/${guide.slug}`, '/og.png', '/sitemap.xml', '/favicon.svg', '/manifest.json']) {
      // no-store를 붙이면 뒤로 갔을 때 답이 사라진다
      expect((await get(off, address)).headers.get('cache-control'), address).toBe('public, max-age=0, must-revalidate');
    }
    const assets = fs.readdirSync(path.join(off.outDir, '_astro'));
    for (const file of assets) {
      expect(file).toMatch(/\.[\w-]{8}\.(js|css|woff2)$/);
      expect((await get(off, `/_astro/${file}`)).headers.get('cache-control'), file).toBe('public, max-age=31536000, immutable');
    }
  });

  test('다른 사이트가 화면을 끼워 넣지 못한다', async () => {
    for (const address of ['/', '/story', '/story/key-money', '/blog', '/ask', '/privacy', '/none']) {
      const { headers } = await get(on, address);
      expect(headers.get('content-security-policy'), address).toContain("frame-ancestors 'none'");
      expect(headers.get('x-content-type-options'), address).toBe('nosniff');
      // no-referrer면 스크립트 없는 문의의 출처가 null이 되어 막힌다
      expect(headers.get('referrer-policy'), address).toBe('strict-origin-when-cross-origin');
    }
  });

  test('광고가 없는 화면은 우리 스크립트만 돌린다', async () => {
    for (const site of [off, on]) {
      const strict = htmlFiles(site).filter((file) => !/^index\.html$|^(story|blog)(\/|\.)/.test(file));
      expect(strict.length).toBeGreaterThanOrEqual(24);
      for (const file of strict) {
        expect((await get(site, addressOf(file))).headers.get('content-security-policy'), file).toContain("script-src 'self';");
        const code = fs.readFileSync(path.join(site.outDir, file), 'utf8');
        // 화면에 박힌 스크립트가 생기면 이 규칙에 막혀 돌지 않는다
        expect(parse(code).querySelectorAll('script:not([src])').map((el) => el.outerHTML), file).toEqual([]);
        expect(code, file).not.toMatch(/daumcdn|kakao_ad_area/);
      }
    }
  });
});

describe('첫 화면의 광고', () => {
  const units = () => page.locator('ins.kakao_ad_area').evaluateAll((all) => all.map((el) => [el.dataset.adUnit, el.dataset.adWidth, el.dataset.adHeight]));

  test.each([
    [320, 'DAN-i04GrqMLeQJPPR0E', '320', '50'],
    [375, 'DAN-i04GrqMLeQJPPR0E', '320', '50'],
    [799, 'DAN-i04GrqMLeQJPPR0E', '320', '50'],
    [800, 'DAN-M3ggCdAeCcSQ7ktD', '728', '90'],
    [1280, 'DAN-M3ggCdAeCcSQ7ktD', '728', '90'],
  ])('%ipx: 맨 아래에 맞는 것 하나만 있고, 넘치거나 화면을 밀지 않는다', async (width, unit, w, h) => {
    await open(off, '/', { width, height: 800 });
    await page.waitForLoadState();
    expect(await units()).toEqual([[unit, w, h]]);
    const ad = page.getByRole('complementary', { name: '광고' });
    expect(await ad.getByText('광고', { exact: true }).isVisible()).toBe(true);
    const box = (await ad.boundingBox())!;
    expect(box.height).toBe(30 + Number(h));
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    // 상황과 전화번호가 모두 광고보다 앞에 있다
    const bottom = await page.locator('.home').evaluate((el) => el.getBoundingClientRect().bottom);
    expect(box.y).toBeGreaterThanOrEqual(bottom);
    // 채워지기 전에도 같은 자리를 차지한다
    await page.locator('ins').evaluate((el) => el.style.setProperty('display', 'none'));
    expect((await ad.boundingBox())!.height).toBe(box.height);
  });

  test('막히거나 화면이 너무 좁으면 자리가 없어진다', async () => {
    await open(off, '/');
    await page.unroute(AD_SCRIPT);
    await page.route(AD_SCRIPT, (route) => route.abort('blockedbyclient'));
    await page.reload();
    await page.locator('aside.ad').waitFor({ state: 'hidden' });
    await context.close();
    await open(off, '/', { width: 300, height: 700 });
    await page.locator('aside.ad').waitFor({ state: 'hidden' });
    expect(await units()).toEqual([]);
  });

  test('직접 질문을 켜면 첫 화면에 글 쓰는 칸이 생기므로 광고가 없다', async () => {
    const code = fs.readFileSync(path.join(on.outDir, 'index.html'), 'utf8');
    expect(code).toContain('id="question"');
    expect(code).not.toMatch(/daumcdn|kakao_ad_area/);
    expect(fs.readFileSync(path.join(on.outDir, 'story.html'), 'utf8')).toContain('kakao_ad_area');
    await open(on, '/', DESKTOP);
    const outside: string[] = [];
    page.on('request', (request) => new URL(request.url()).origin !== on.url && outside.push(request.url()));
    await page.reload();
    expect(outside).toEqual([]);
  });
});

describe.each([
  ['휴대폰', PHONE],
  ['데스크톱', DESKTOP],
])('첫 공개의 모습으로 끝까지 간다: %s', (_, viewport) => {
  test('첫 화면 → 안내 → 사연 → 블로그 → 문의', async () => {
    await open(off, '/', viewport);
    // 다른 곳을 부르는 것은 첫 화면, 사연, 블로그의 광고뿐이다
    const outside: string[] = [];
    page.on('request', (request) => {
      const { origin, pathname } = new URL(request.url());
      if (origin !== off.url) outside.push(`${new URL(page.url()).pathname.split('/')[1]} ${origin}${pathname}`);
    });
    const menu = (name: string) => page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link', { name }).click();

    await page.getByRole('link', { name: guide.title }).click();
    await page.waitForURL(`**/guide/${guide.slug}`);
    while (!(await page.locator('.result[open]').count())) {
      const text = await page.locator('.q:visible h2').innerText();
      await page.locator('.q:visible .option').first().press('Enter');
      await expect.poll(async () => (await page.locator('.result[open]').count()) > 0 || (await page.locator('.q:visible h2').innerText()) !== text).toBe(true);
    }
    const result = page.locator('.result[open]');
    await result.getByRole('link', { name: /제\d+조/ }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    await page.evaluate(() => Object.assign(window, { print: () => Object.assign(window, { printed: true }) }));
    await button('인쇄하거나 PDF로 저장').click();
    expect(await page.evaluate(() => (window as any).printed)).toBe(true);

    await menu('법률 사연');
    await page.waitForURL('**/story');
    await page.locator('main a[href^="/story/"]:visible').first().click();
    await page.locator('.tale').waitFor();
    await menu('블로그');
    await page.waitForURL('**/blog');
    await page.locator('main a[href^="/blog/"]:visible').first().click();
    await page.locator('.onward').waitFor();

    await menu('문의');
    await page.waitForURL('**/contact');
    const message = page.getByLabel('내용 (꼭 적어 주세요)');
    await message.fill('안내의 글자가 작아 보여요');
    expect(wrong).toEqual([]);
    expect([...new Set(outside)]).toEqual([`story ${AD_SCRIPT}`, `blog ${AD_SCRIPT}`]);
    // 비밀값을 넣지 않은 진짜 함수: 못 보냈다고 알리고 쓴 글을 둔다
    const [response] = await Promise.all([page.waitForResponse('**/api/contact'), button('보내기').click()]);
    expect(response.status()).toBe(502);
    await page.getByText('지금은 보내지 못했습니다').filter({ visible: true }).first().waitFor();
    expect(await message.inputValue()).toBe('안내의 글자가 작아 보여요');
    await page.route('**/api/contact', (route) => route.fulfill({ json: { ok: true } }));
    await button('보내기').click();
    await page.getByRole('heading', { name: '문의를 보냈습니다' }).waitFor();
  });
});

test('스크립트가 없어도 문의 함수가 문의 화면으로 돌려보낸다', async () => {
  context = await browser.newContext({ javaScriptEnabled: false });
  page = await context.newPage();
  await page.goto(`${off.url}/contact`);
  await page.getByLabel('내용 (꼭 적어 주세요)').fill('스크립트 없이 보냅니다');
  await button('보내기').click();
  await page.waitForURL('**/contact#failed');
  expect(await page.locator('#failed').isVisible()).toBe(true);
});

test('직접 질문을 켜면 첫 화면 → 질문 → 답 → 근거 → 이어 묻기 → 오류 신고까지 간다', async () => {
  const PAY = '근로자퇴직급여 보장법 제9조';
  const { title, text, enforce, url } = getArticle(PAY);
  const answer = (conclusion: string) => ({
    kind: 'answer',
    conclusion: [{ text: conclusion, cites: [{ source_id: PAY, quote: '그 지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다' }] }],
    steps: [],
    notes: [],
    sources: [{ id: PAY, kind: '조문', title, text, date: enforce, url, proviso: '', delegated: false }],
    options: [],
    disclaimer: '',
  });
  const replies = [answer('법은 14일 이내에 지급하도록 정합니다.'), answer('합의하면 늦출 수 있습니다.')];
  const asked: { question: string; history: unknown[] }[] = [];
  const sent: { qa?: unknown }[] = [];

  await open(on, '/', DESKTOP);
  await page.route('**/api/ask', (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: replies.shift() });
  });
  await page.route('**/api/contact', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.locator('#question').fill('퇴직금은 언제까지 받아야 하나요?');
  await button('질문하기').click();
  await page.waitForURL('**/ask');
  await expect.poll(() => page.locator('#question').inputValue()).toBe('퇴직금은 언제까지 받아야 하나요?');
  await button('질문하기').click();
  await page.getByText('법은 14일 이내에 지급하도록 정합니다.').waitFor();

  await page.locator('.turn').getByRole('link', { name: '퇴직급여법 제9조' }).first().click();
  expect(await page.locator('dialog mark').count()).toBeGreaterThan(0);
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();

  await page.locator('#question').fill('더 늦게 줘도 되나요?');
  await button('질문하기').click();
  await page.getByText('합의하면 늦출 수 있습니다.').waitFor();
  expect(asked.map(({ question, history }) => [question, history.length])).toEqual([
    ['퇴직금은 언제까지 받아야 하나요?', 0],
    ['더 늦게 줘도 되나요?', 1],
  ]);

  await button('답변 오류 신고').last().click();
  await page.waitForURL('**/contact');
  await page.getByRole('checkbox', { name: '이 질문과 답을 함께 보냅니다' }).check();
  await page.getByLabel('내용 (꼭 적어 주세요)').fill('기한이 다른 것 같습니다');
  await button('보내기').click();
  await page.getByRole('heading', { name: '문의를 보냈습니다' }).waitFor();
  expect(sent[0]).toMatchObject({ type: 'wrong_answer', qa: { question: '더 늦게 줘도 되나요?', answer: expect.stringContaining('합의하면 늦출 수 있습니다.') } });
  expect(wrong).toEqual([]);
});

test('보안 규칙이 광고 스크립트를 싣는 것을 막지 않는다', async () => {
  context = await browser.newContext({ viewport: PHONE });
  page = await context.newPage();
  await page.route('https://t1.daumcdn.net/**', (route) => route.fulfill({ contentType: 'text/javascript', body: 'window.adLoaded = 1' }));
  await page.goto(`${on.url}/story`);
  await expect.poll(() => page.evaluate(() => (window as any).adLoaded)).toBe(1);
});
