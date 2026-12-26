import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parse } from 'node-html-parser';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import meta from '../../../corpus/meta.json' with { type: 'json' };
import storyList from '../../src/data/stories.json' with { type: 'json' };
import type { Guide } from '../../src/lib/guide.ts';
import { getSource, hasQuote } from '../../src/lib/laws.ts';
import { hasPrivate } from '../../src/lib/privacy.ts';
import type { Cite, Story } from '../../src/lib/types.ts';
import { launch, serve } from './harness.ts';

const SRC = path.join(import.meta.dirname, '../../src');
const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const AD_SCRIPT = 'https://t1.daumcdn.net/kas/static/ba.min.js';
const HEAD = '자주 겪는 상황을 정리한 사연입니다. 답은 실려 있지 않습니다.';
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const SIZES = [
  ['휴대폰', PHONE],
  ['데스크톱', DESKTOP],
] as const;
vi.setConfig({ testTimeout: 90_000 });

const stories = storyList as Story[];
const guideOf = (slug: string): Guide => JSON.parse(fs.readFileSync(path.join(SRC, `content/guides/${slug}.json`), 'utf8'));
/** 화면 코드와 따로 읽는다. 머리말은 한 줄에 값 하나이고 값은 JSON이다. */
const posts = fs
  .readdirSync(path.join(SRC, 'content/blog'))
  .filter((file) => file.endsWith('.md'))
  .map((file) => {
    const [, head, body] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(fs.readFileSync(path.join(SRC, 'content/blog', file), 'utf8'))!;
    const value = (key: string) => {
      const line = new RegExp(`^${key}: (.+)$`, 'm').exec(head!);
      return line ? JSON.parse(line[1]!) : undefined;
    };
    const cites = [...head!.matchAll(/^ {2}- (\{.+\})$/gm)].map((line) => JSON.parse(line[1]!) as Cite & { label: string });
    return { slug: value('slug') as string, title: value('title') as string, area: value('area') as string, guide: value('guide') as string | undefined, stories: (value('stories') ?? []) as string[], cites, body: body! };
  });

const NOTED = stories.filter(({ note }) => note);
const GUIDED = stories.find(({ guide, note }) => guide && !note)!;
const PLAIN = stories.find(({ guide, note }) => !guide && !note)!;
const POST = posts.find(({ slug }) => slug === 'gym-refund-rules')!;
const LOOSE = posts.find(({ guide }) => !guide)!;
const PAGES = ['/story', '/blog', `/story/${GUIDED.slug}`, `/story/${PLAIN.slug}`, `/story/${NOTED[0]!.slug}`, `/blog/${POST.slug}`];

type Site = Awaited<ReturnType<typeof serve>>;
let browser: Browser;
let site: Site;
let withAds: Site;
let askOff: Site;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  browser = await launch();
  site = await serve('./src', { PUBLIC_ASK: 'on' });
  withAds = await serve('./src', { PUBLIC_ASK: 'on', PUBLIC_ADS: '' });
  askOff = await serve('./src');
}, 400_000);
afterAll(async () => {
  await browser?.close();
  for (const built of [site, withAds, askOff]) await built?.stop();
}, 60_000);
afterEach(() => context?.close());

/** 실제 광고 서버는 부르지 않는다 */
async function open(address: string, viewport: { width: number; height: number } = PHONE, { js = true, base = site.url, ad = '' } = {}) {
  context = await browser.newContext({ viewport, javaScriptEnabled: js });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.route(AD_SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: ad }));
  await page.goto(base + address);
}
const squeeze = (text: string) => text.replace(/\s+/g, '');
const html = (file: string, built = site) => fs.readFileSync(path.join(built.outDir, file), 'utf8');
const read = (file: string, built = site) => parse(html(file, built));
const all = (root: ReturnType<typeof read>, selector: string) => root.querySelectorAll(selector);
const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
const seriousProblems = async () => {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const { violations } = await (window as any).axe.run();
    return violations
      .filter(({ impact }: any) => impact === 'serious' || impact === 'critical')
      .map(({ id, nodes }: any) => `${id}: ${nodes[0].html}`);
  });
};
const panel = () => page.getByRole('dialog');

describe('사연 글', () => {
  test('80개가 저마다 주소와 머리말을 가지고, 본문은 자료와 글자가 같다', () => {
    for (const { slug, title, body } of stories) {
      const root = read(`story/${slug}.html`);
      expect(all(root, 'h1').map((el) => el.text), slug).toEqual([title]);
      expect(all(root, 'article').some((el) => el.text.includes(HEAD)), slug).toBe(true);
      expect(all(root, '.tale p').map((el) => el.text).join('\n\n'), slug).toBe(body);
      expect(root.text, slug).not.toMatch(/조회|읽기 시간|작성자|\d+분 (읽기|분량)/);
      // 날짜는 법령 기준일뿐이다
      expect([...new Set(all(root, 'time').map((el) => el.text))], slug).toEqual([meta.law_date]);
    }
  });

  test('맞는 안내가 있으면 안내로, 없으면 직접 질문으로 이어진다', () => {
    for (const { slug, guide } of stories) {
      const links = all(read(`story/${slug}.html`), '.onward a').map((el) => el.getAttribute('href'));
      expect(links, slug).toEqual([guide ? `/guide/${guide}` : '/ask']);
    }
  });

  test('바로잡음은 사연 바로 다음에 근거와 함께 늘 보인다', () => {
    expect(NOTED).toHaveLength(8);
    for (const { slug, note } of NOTED) {
      const root = read(`story/${slug}.html`);
      const fix = all(root, '.tale + .fix');
      expect(fix, slug).toHaveLength(1);
      expect(fix[0]!.querySelector('h2')!.text).toBe('바로잡음');
      expect(squeeze(fix[0]!.querySelector('.claim-text')!.text)).toBe(squeeze(note!.text));
      expect(fix[0]!.querySelectorAll('details, [hidden]')).toEqual([]);
      const quotes = fix[0]!.querySelectorAll('.cite').flatMap((el) => JSON.parse(el.getAttribute('data-quotes')!) as string[]);
      expect(quotes.sort()).toEqual(note!.cites.map(({ quote }) => quote).sort());
    }
    expect(all(read(`story/${PLAIN.slug}.html`), '.fix')).toEqual([]);
  });

  test.each(SIZES)('바로잡음의 근거를 누르면 조문이 열리고 형광펜이 바탕과 다르다: %s', async (_, viewport) => {
    await open(`/story/${NOTED[0]!.slug}`, viewport);
    const color = (selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
    const plate = await color('.fix .plate');
    expect(plate).not.toBe(await color('.tale .plate'));
    await page.locator('.fix .cite').first().click();
    await panel().waitFor();
    expect(squeeze((await page.locator('dialog mark').allTextContents()).join(''))).toContain(squeeze(NOTED[0]!.note!.cites[0]!.quote));
    expect(await color('.fix .claim-text')).not.toBe(plate);
    expect(await color('.fix .claim-text')).not.toBe('rgba(0, 0, 0, 0)');
  });

  test('다른 사연과 글로 이어지고, 자기 자신은 없다', () => {
    for (const { slug, area } of stories) {
      const links = all(read(`story/${slug}.html`), '.next a').map((el) => el.getAttribute('href')!);
      expect(links.length, slug).toBeGreaterThanOrEqual(3);
      expect(new Set(links).size, slug).toBe(links.length);
      expect(links).not.toContain(`/story/${slug}`);
      for (const other of links.filter((href) => href.startsWith('/story/'))) expect(stories.find((item) => `/story/${item.slug}` === other)!.area).toBe(area);
      expect(links.filter((href) => href.startsWith('/blog/')).sort()).toEqual(posts.filter((post) => post.stories.includes(slug)).map((post) => `/blog/${post.slug}`).sort());
    }
  });
});

test('안내, 블로그, 바로잡음이 있는 사연에서 틀린 내용을 알릴 수 있다', () => {
  const guides = fs.readdirSync(path.join(askOff.outDir, 'guide')).map((file) => `guide/${file}`);
  const noted = stories.map(({ slug, note }) => [`story/${slug}.html`, !!note] as const);
  for (const [file, has] of [...guides.map((file) => [file, true] as const), ...posts.map(({ slug }) => [`blog/${slug}.html`, true] as const), ...noted]) {
    const links = all(read(file, askOff), 'main a[href^="/contact"]');
    expect(links.length > 0, file).toBe(has);
    for (const link of links) expect([link.getAttribute('href'), link.text.trim()], file).toEqual(['/contact#wrong', '틀린 내용 알리기']);
  }
});

describe('사연에서 직접 질문으로', () => {
  const go = () => page.locator('.onward a').click();

  test('사연이 칸에 채워지고, 보내지 않고, 주소와 저장소에는 없다', async () => {
    await open(`/story/${PLAIN.slug}`);
    const sent: string[] = [];
    page.on('request', (request) => sent.push(request.url()));
    await go();
    await page.waitForURL('**/ask');
    await expect.poll(() => page.locator('#question').inputValue()).toBe(PLAIN.body);
    expect(page.url()).toBe(`${site.url}/ask`);
    expect(await page.getByText('적은 질문을 옮겨 왔습니다').isVisible()).toBe(true);
    expect(sent.filter((url) => url.includes('/api/'))).toEqual([]);
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
  });

  test('두 번 눌러도, 한 번 실패한 뒤에도 글이 채워지고 뒤로 한 번에 사연으로 돌아온다', async () => {
    await open(`/story/${PLAIN.slug}`);
    await page.route('**/ask', (route) => route.abort('aborted'));
    await go();
    await page.waitForTimeout(200);
    await page.unroute('**/ask');
    await page.locator('.onward a').evaluate((el) => {
      (el as HTMLElement).click();
      (el as HTMLElement).click();
    });
    await expect.poll(() => page.url()).toBe(`${site.url}/ask`); // 첫 이동이 끊겨 waitForURL은 쓰지 못한다
    await expect.poll(() => page.locator('#question').inputValue()).toBe(PLAIN.body);
    await page.goBack();
    await page.waitForURL(`**/story/${PLAIN.slug}`);
    await page.getByRole('heading', { level: 1, name: PLAIN.title }).waitFor();
    await go();
    await expect.poll(() => page.locator('#question').inputValue()).toBe(PLAIN.body);
  });

  test('보낼 수 있는 길이이고, 번호처럼 보여 가려질 글자가 없다', () => {
    for (const { slug, body } of stories) {
      expect([...body].length, slug).toBeLessThanOrEqual(500);
      expect(hasPrivate(body), slug).toBe(false);
    }
  });

  test('스크립트가 없으면 직접 질문 화면으로 간다', async () => {
    await open(`/story/${PLAIN.slug}`, PHONE, { js: false });
    await go();
    await page.waitForURL('**/ask');
  });

  test('직접 질문을 끄면 안내가 없다고 말하고 공식 기관을 먼저 보인다', async () => {
    const tels = { labor: ['1350', '132'], housing: ['132'], consumer: ['1372', '132'], traffic: ['132'] };
    for (const { slug, guide, blog, area } of stories) {
      const root = read(`story/${slug}.html`, askOff);
      const onward = root.querySelector('.onward')!;
      const links = onward.querySelectorAll('a').map((el) => el.getAttribute('href')!);
      expect(onward.text.includes('꼭 맞는 안내는 아직 없습니다'), slug).toBe(!guide);
      if (guide) expect(links, slug).toEqual([`/guide/${guide}`]);
      else {
        // 첫 화면에는 이 사연에 맞는 상황이 없으니 보내지 않는다
        expect(links, slug).toEqual([...tels[area].map((tel) => `tel:${tel}`), ...(blog ? [`/blog/${blog}`] : [])]);
        expect(onward.text, slug).not.toContain('상황을 고르면');
      }
      if (blog) expect(onward.text, slug).toContain(posts.find((post) => post.slug === blog)!.title);
      // 바로 위에서 이어 준 글을 되풀이하지 않는다
      const next = all(root, '.next a').map((el) => el.getAttribute('href')!);
      expect(next.length, slug).toBeGreaterThanOrEqual(2);
      expect(next.filter((href) => links.includes(href)), slug).toEqual([]);
    }
    for (const { slug } of posts) expect(html(`blog/${slug}.html`, askOff)).not.toContain('href="/ask"');
    for (const viewport of [PHONE, DESKTOP]) {
      await open(`/story/${stories.find(({ blog }) => blog)!.slug}`, viewport, { base: askOff.url });
      expect(await page.getByRole('link', { name: '132 대한법률구조공단' }).isVisible()).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      expect((await box('.onward .post a')).height).toBeGreaterThanOrEqual(44);
      expect(await seriousProblems()).toEqual([]);
      await context.close();
    }
  });
});

describe('블로그 글', () => {
  test('제목에 다 담았다고 과장하는 말이 없다', () => {
    expect(posts.filter(({ title }) => /완벽|총정리|모든 것/.test(title)).map(({ title }) => title)).toEqual([]);
  });

  test('17개가 저마다 주소, 법령 기준일, 면책 문구를 가진다', () => {
    expect(posts).toHaveLength(17);
    for (const { slug, title } of posts) {
      const root = read(`blog/${slug}.html`);
      expect(all(root, 'h1').map((el) => el.text)).toEqual([title]);
      const text = root.querySelector('article')!.text.replace(/\s+/g, ' ');
      expect(text, slug).toContain(`법령 기준일 ${meta.law_date}`);
      expect(text, slug).toContain('일반적인 법률 정보이며 법률 자문이 아닙니다.');
      expect(text, slug).not.toMatch(/\[\[|cite:/);
    }
  });

  test('본문의 글자가 빠지지 않고, 근거가 그것을 단 문단에 모두 있다', () => {
    for (const { slug, body, cites } of posts) {
      const root = read(`blog/${slug}.html`);
      const written = body.replace(/\[\[cite:\d+\]\]/g, '').replace(/^(## |- )/gm, '');
      const shown = all(root, 'article .section h2, article .claim > p').map((el) => el.text).join('');
      expect(squeeze(shown), slug).toBe(squeeze(written));

      const sources = all(root, 'article[data-source]').map((el) => ({ title: el.querySelector('[data-of="title"]')!.text, text: el.querySelector('[data-of="text"]')!.text }));
      const lines = body.split('\n').filter((line) => line.trim() && !line.startsWith('## '));
      const claims = all(root, 'article .claim');
      expect(claims).toHaveLength(lines.length);
      lines.forEach((line, i) => {
        const wanted = [...line.matchAll(/\[\[cite:(\d+)\]\]/g)].map(([, n]) => cites[Number(n)]!);
        const links = claims[i]!.querySelectorAll('.cite');
        const found = links.flatMap((el) => (JSON.parse(el.getAttribute('data-quotes')!) as string[]).map((quote) => ({ quote, ...sources[Number(el.getAttribute('data-source'))]! })));
        expect(found.map(({ quote }) => quote).sort(), line).toEqual([...new Set(wanted.map(({ quote }) => quote))].sort());
        for (const { quote, title, text } of found) {
          expect(hasQuote(text, quote), quote).toBe(true);
          expect(wanted.some((cite) => cite.quote === quote && getSource(cite.source).title === title), quote).toBe(true);
        }
        // 한 문단에서 한 구절만 인용한 근거의 이름은 글에 적힌 이름과 같다
        for (const link of links) {
          const quotes = JSON.parse(link.getAttribute('data-quotes')!) as string[];
          if (quotes.length === 1) expect(wanted.map(({ label }) => label)).toContain(link.text.trim());
        }
      });
    }
  });

  test('글 끝에서 맞는 안내로, 없으면 없다고 말하고 공식 기관으로 이어진다', () => {
    for (const { slug, area, guide, stories: related } of posts) {
      const root = read(`blog/${slug}.html`);
      const first = { labor: '1350', housing: '132', consumer: '1372', traffic: '132' }[area];
      expect(all(root, '.onward a')[0]!.getAttribute('href'), slug).toBe(guide ? `/guide/${guide}` : `tel:${first}`);
      expect(root.querySelector('.onward')!.text.includes('이 글에 꼭 맞는 안내는 아직 없습니다'), slug).toBe(!guide);
      if (guide) expect(root.querySelector('.onward')!.text).toContain(guideOf(guide).title);
      expect(all(root, '.next a').map((el) => el.getAttribute('href')), slug).toEqual(related.map((story) => `/story/${story}`));
    }
  });

  test.each(SIZES)('근거를 누르면 조문이 열리고 그 근거가 받치는 문장에만 형광펜을 칠한다: %s', async (_, viewport) => {
    await open(`/blog/${POST.slug}`, viewport);
    const claim = page.locator('article .claim').first();
    const painted = () =>
      claim.locator('p > span').evaluateAll((spans) => spans.map((el) => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)'));
    expect(await painted()).toEqual([false, false, false]);
    await claim.getByRole('link', { name: '방문판매법 제52조' }).click();
    expect(await panel().getByRole('heading').innerText()).toContain('방문판매 등에 관한 법률 제52조');
    expect(squeeze((await page.locator('dialog mark').allTextContents()).join(''))).toBe(squeeze(POST.cites[4]!.quote));
    expect(await painted()).toEqual([false, false, true]);
    await page.keyboard.press('Escape');
    await panel().waitFor({ state: 'hidden' });
    expect(await painted()).toEqual([false, false, false]);
    // 두 문장이 함께 든 근거는 둘 다 칠한다
    await claim.getByRole('link', { name: '방문판매법 제31조 본문·단서' }).press('Enter');
    expect(await painted()).toEqual([true, true, false]);
  });

  test('스크립트가 없어도 본문과 근거 링크를 쓸 수 있다', async () => {
    await open(`/blog/${POST.slug}`, PHONE, { js: false });
    const cite = page.locator('article .cite').first();
    expect(await cite.isVisible()).toBe(true);
    expect(decodeURI((await cite.getAttribute('href'))!)).toMatch(/^https:\/\/www\.law\.go\.kr\/법령\/방문판매/);
    expect(await page.locator('.sources').isVisible()).toBe(false);
  });

  test('화면 하나가 압축하기 전에 300KB를 넘지 않는다', () => {
    for (const file of ['story.html', 'blog.html', ...stories.map(({ slug }) => `story/${slug}.html`), ...posts.map(({ slug }) => `blog/${slug}.html`)])
      expect(Buffer.byteLength(html(file)), file).toBeLessThan(300 * 1024);
  });
});

describe('목록', () => {
  const rows = () => page.locator('.belt li').filter({ visible: true });
  const filter = (name: string) => page.getByRole('navigation', { name: '분야' }).getByRole('link', { name, exact: true });
  const chosen = () => page.getByRole('navigation', { name: '분야' }).locator('[aria-current]').allInnerTexts();

  test('모든 글이 분야로 묶여 있고 머리말이 있다', () => {
    const story = read('story.html');
    expect(story.querySelector('main')!.text).toContain(HEAD);
    const blog = read('blog.html');
    expect(blog.querySelector('main')!.text.replace(/\s+/g, ' ')).toContain(`법령 기준일 ${meta.law_date}`);
    for (const area of ['labor', 'housing', 'consumer', 'traffic']) {
      expect(all(story, `#${area} li a`).map((el) => el.getAttribute('href'))).toEqual(stories.filter((item) => item.area === area).map(({ slug }) => `/story/${slug}`));
      expect(all(blog, `#${area} li a`).map((el) => el.getAttribute('href')).sort()).toEqual(posts.filter((item) => item.area === area).map(({ slug }) => `/blog/${slug}`).sort());
    }
  });

  test.each([
    ['/story', 80],
    ['/blog', 17],
  ])('스크립트가 없어도 전부 보이고 분야로 뛰어갈 수 있다: %s', async (address, count) => {
    await open(address, PHONE, { js: false });
    expect(await rows().count()).toBe(count);
    expect(await page.getByText('모두 보기').filter({ visible: true }).count()).toBe(0);
    await filter('교통사고').click();
    const heading = page.locator('#traffic h2');
    expect(await heading.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(PHONE.height / 2);
    expect(await rows().count()).toBe(count);
  });

  test.each(SIZES)('처음에는 분야마다 여섯 개, 고르면 그 분야의 스무 개: %s', async (_, viewport) => {
    await open('/story', viewport);
    expect(await rows().count()).toBe(24);
    expect(await chosen()).toEqual(['전체']);
    await filter('셋집').click();
    expect(await rows().count()).toBe(20);
    expect(await page.locator('.belt').filter({ visible: true }).count()).toBe(1);
    expect(await chosen()).toEqual(['셋집']);
    expect(page.url()).toBe(`${site.url}/story#housing`);
    expect(await filter('셋집').evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
    await filter('전체').click();
    expect(await rows().count()).toBe(24);
    await page.goBack();
    await expect.poll(() => rows().count()).toBe(20);
    await page.goBack();
    await expect.poll(() => rows().count()).toBe(24);
  });

  test('모두 보기를 누르면 그 분야의 처음부터 보인다', async () => {
    await open('/story');
    await page.getByRole('link', { name: '교통사고 사연 20개 모두 보기' }).click();
    expect(await rows().count()).toBe(20);
    expect(await chosen()).toEqual(['교통사고']);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    // 다음 Tab은 이 분야의 첫 사연이다
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement!.getAttribute('href'))).toBe(`/story/${stories.find(({ area }) => area === 'traffic')!.slug}`);
  });

  test('본문 바로 가기와 새로고침에도 고른 분야가 남는다', async () => {
    await open('/story#consumer');
    await expect.poll(chosen).toEqual(['구매·환불']);
    expect(await rows().count()).toBe(20);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.reload();
    await expect.poll(chosen).toEqual(['구매·환불']);
    await page.locator('.skip').focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement!.id)).toBe('main');
    await page.waitForTimeout(100);
    expect(await chosen()).toEqual(['구매·환불']);
    expect(await rows().count()).toBe(20);
    expect(page.url()).toBe(`${site.url}/story#consumer`);
    // 다음 Tab은 본문의 첫 링크다
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('전체');
    await page.reload();
    await expect.poll(chosen).toEqual(['구매·환불']);
  });

  test('옛 주소의 ?category=도 알아듣고, 없는 분야면 전체를 보인다', async () => {
    await open('/story?category=traffic');
    await expect.poll(chosen).toEqual(['교통사고']);
    await filter('전체').click();
    expect(await rows().count()).toBe(24);
    await page.goBack();
    await expect.poll(chosen).toEqual(['교통사고']);
    expect(page.url()).toBe(`${site.url}/story?category=traffic`);
    await page.goto(`${site.url}/story?category=none#nothing`);
    await expect.poll(chosen).toEqual(['전체']);
    expect(await rows().count()).toBe(24);
  });

  test('사연 글의 분야 링크는 그 분야로 거른 목록이다', async () => {
    await open(`/story/${PLAIN.slug}`);
    await page.getByRole('navigation', { name: '지금 위치' }).getByRole('link', { name: '일터 사연' }).click();
    await expect.poll(chosen).toEqual(['일터']);
  });

  test('블로그도 분야로 거르고, 줄여 보이지 않는다', async () => {
    await open('/blog');
    expect(await rows().count()).toBe(17);
    await filter('일터').click();
    expect(await rows().count()).toBe(5);
  });
});

describe('광고', () => {
  const FILES = ['story.html', 'blog.html', ...stories.map(({ slug }) => `story/${slug}.html`), ...posts.map(({ slug }) => `blog/${slug}.html`)];

  test('끄면 자리도 없다', async () => {
    for (const file of FILES) expect(html(file), file).not.toMatch(/daumcdn|kakao_ad_area|class="ad /);
  });

  test('켜면 사연과 블로그에만 하나씩, 글에서는 본문 아래에 있다', () => {
    for (const file of FILES) {
      const root = read(file, withAds);
      const found = all(root, 'ins.kakao_ad_area');
      expect(found.map((el) => el.getAttribute('data-ad-unit')), file).toEqual(['DAN-lJv0UFXMhOFUlRhD']);
      const code = html(file, withAds);
      if (file.includes('/')) expect(code.indexOf('<aside class="ad '), file).toBeGreaterThan(code.indexOf('</article>'));
      else expect(code.indexOf('<aside class="ad '), file).toBeGreaterThan(code.lastIndexOf('class="belt"'));
    }
    const others = fs
      .readdirSync(withAds.outDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.html') && !FILES.includes(file));
    expect(others.length).toBeGreaterThanOrEqual(25);
    for (const file of others) {
      expect(html(file, withAds), file).not.toMatch(/daumcdn|kakao_ad_area/);
      // 묶인 스크립트에 섞여 들어가지도 않는다
      const scripts = [...html(file, withAds).matchAll(/src="(\/_astro\/[^"]+\.js)"/g)].map(([, src]) => src!);
      for (const src of scripts) expect(html(src, withAds), `${file} ${src}`).not.toContain('daumcdn');
    }
  });

  test('이용자가 쓴 글을 받는 칸이 이 화면들에는 없다', () => {
    for (const file of FILES) expect(all(read(file, withAds), 'input, textarea, select, form, [contenteditable]'), file).toEqual([]);
  });

  /** 광고 코드인 척하고 화면 사이에 오가는 것을 모두 적는다 */
  const SPY = `
    const seen = (window.seen = []);
    const look = (value) => value && seen.push(JSON.stringify(value));
    const peek = () => { look(history.state); look(window.name); };
    peek();
    addEventListener('popstate', (event) => { look(event.state); peek(); }, true);
    addEventListener('pagehide', peek);
    setInterval(peek, 1);
    const save = () => sessionStorage.setItem('seen', (sessionStorage.getItem('seen') ?? '') + seen.join());
    addEventListener('pagehide', save);
  `;

  test('사연에서 물은 뒤 앞뒤로 오가도 광고 코드가 질문과 답을 보지 못한다', async () => {
    await open(`/story/${PLAIN.slug}`, PHONE, { base: withAds.url, ad: SPY });
    await page.waitForFunction(() => 'seen' in window);
    await page.locator('.onward a').click();
    await page.waitForURL('**/ask');
    await page.locator('#question').fill('비밀스러운 내 사정입니다');
    await page.waitForTimeout(600);
    await page.goBack();
    await page.waitForURL(`**/story/${PLAIN.slug}`);
    await page.waitForFunction(() => 'seen' in window);
    await page.goForward();
    await page.waitForURL('**/ask');
    await page.locator('#question').waitFor();
    const seen = await page.evaluate(() => sessionStorage.getItem('seen') ?? '');
    expect(seen).not.toBe(''); // 엿보기는 돌고 있었다. 넘기는 사연은 공개된 글이다.
    expect(seen).not.toContain('비밀스러운');
  });

  test.each(['/story', '/blog', `/story/${PLAIN.slug}`, `/blog/${POST.slug}`])('넘기다 만 글이 탭에 남아 있어도 광고 코드가 보지 못한다: %s', async (address) => {
    await open('/ask', PHONE, { base: withAds.url, ad: SPY });
    await page.evaluate(() => (window.name = '비밀스러운 내 사정입니다'));
    await page.goto(withAds.url + address);
    await page.waitForFunction(() => 'seen' in window);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => (window as any).seen)).toEqual([]);
  });

  test.each(['/story', '/blog', `/story/${PLAIN.slug}`, `/blog/${POST.slug}`])('막히면 자리와 오류 없이 본문이 그대로다: %s', async (address) => {
    context = await browser.newContext({ viewport: PHONE });
    page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(AD_SCRIPT, (route) => route.abort('blockedbyclient'));
    await page.goto(withAds.url + address);
    expect(await page.locator('aside.ad').count()).toBe(1);
    await page.locator('aside.ad').waitFor({ state: 'hidden' });
    expect(await page.locator('.next a, .belt a').first().isVisible()).toBe(true);
    expect(errors).toEqual([]);
  });

  test.each([320, 375, 768, 1024, 1280])('%ipx: 광고 자리가 있어도 넘치지 않고 본문의 왼쪽 선에 있다', async (width) => {
    for (const address of ['/story', `/blog/${POST.slug}`]) {
      await open(address, { width, height: 800 }, { base: withAds.url });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      expect(await page.getByText('광고', { exact: true }).isVisible()).toBe(true);
      expect((await box('aside.ad')).height).toBeGreaterThanOrEqual(280);
      const line = address === '/story' ? 'main' : '.plate';
      if (width >= 768) expect(Math.abs((await box('aside.ad')).x - (await box(line)).x)).toBeLessThan(1);
      await context.close();
    }
  });
});

test.each([320, 375, 640, 768, 899, 900, 1024, 1280, 1920])('%ipx: 넘치지 않고, 누르는 곳은 44px, 글은 16px 이상이다', async (width) => {
  const look = () =>
    page.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll<HTMLElement>('main a, main button')]
        .filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 44)
        .map((el) => el.outerHTML.slice(0, 120)),
      tiny: [...document.querySelectorAll<HTMLElement>('main *')]
        .filter((el) => el.checkVisibility() && el.innerText && parseFloat(getComputedStyle(el).fontSize) < 16)
        .map((el) => el.outerHTML.slice(0, 120)),
      cut: [...document.querySelectorAll<HTMLElement>('main :is(a, p, h1, h2)')]
        // 연 근거는 검은 바탕이 글자 밖으로 조금 나온다
        .filter((el) => el.checkVisibility() && !el.matches('[aria-expanded="true"]') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
        .map((el) => el.outerHTML.slice(0, 120)),
    }));
  for (const address of PAGES) {
    await open(address, { width, height: 800 });
    expect(await look(), address).toEqual({ over: 0, small: [], tiny: [], cut: [] });
    if (await page.locator('main .cite').count()) {
      await page.locator('main .cite').first().click();
      await panel().waitFor();
      await page.waitForTimeout(250);
      if (width >= 1024) expect(await look(), `${address} 조문`).toEqual({ over: 0, small: [], tiny: [], cut: [] });
    }
    await context.close();
  }
});

test.each(SIZES)('접근성 문제가 없다: %s', async (_, viewport) => {
  for (const address of [...PAGES, `/blog/${LOOSE.slug}`]) {
    await open(address, viewport);
    await page.waitForTimeout(100);
    expect(await seriousProblems(), address).toEqual([]);
    await context.close();
  }
});

test('자판으로 목록에서 글로, 글에서 다음으로 갈 수 있고 초점이 보인다', async () => {
  await open('/story', DESKTOP);
  await page.locator('.belt a').first().focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await page.waitForURL(`**/story/${stories[0]!.slug}`);
  const order: string[] = [];
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => (document.activeElement?.closest('main') ? document.activeElement.getAttribute('href')! : '')));
  }
  const inside = order.filter(Boolean);
  expect(inside.slice(0, 3)).toEqual(['/story', '/story#labor', `/guide/${stories[0]!.guide}`]);
});

test('움직임을 줄이는 설정이면 움직이지 않는다', async () => {
  await open(`/story/${GUIDED.slug}`, DESKTOP);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('선이 머리에서 이어질 곳의 판까지 끊기지 않는다', async () => {
  for (const [, viewport] of SIZES) {
    for (const address of [`/story/${GUIDED.slug}`, `/story/${NOTED[0]!.slug}`, `/blog/${POST.slug}`]) {
      await open(address, viewport);
      const top = (await box('header')).height;
      const slab = await box('.onward .slab');
      const lines = await page.locator('.read .lane').evaluateAll((els) =>
        els.map((el) => {
          const { top, bottom } = el.getBoundingClientRect();
          return [top + scrollY, bottom + scrollY];
        }),
      );
      expect(Math.abs(lines[0]![0]! - top), address).toBeLessThan(1);
      for (let i = 1; i < lines.length; i += 1) expect(lines[i]![0]!, address).toBeLessThanOrEqual(lines[i - 1]![1]! + 0.5);
      expect(lines.at(-1)![1]!, address).toBeGreaterThanOrEqual(slab.y - 0.5);
      expect(lines.at(-1)![1]!, address).toBeLessThanOrEqual(slab.y + slab.height);
      await context.close();
    }
  }
});

describe('인쇄', () => {
  test.each(['/story', '/blog'])('목록에는 메뉴와 광고가 없고 모든 글과 면책 문구가 있다: %s', async (address) => {
    await open(address, DESKTOP, { base: withAds.url });
    await page.emulateMedia({ media: 'print' });
    for (const selector of ['body > header', 'body > footer nav', '.ad', 'nav']) {
      for (const el of await page.locator(selector).all()) expect(await el.isVisible(), selector).toBe(false);
    }
    expect(await page.locator('.belt li').filter({ visible: true }).count()).toBe(address === '/story' ? 80 : 17);
    expect(await page.locator('body > footer').innerText()).toContain('일반적인 법률 정보이며 법률 자문이 아닙니다.');
  });

  test('메뉴, 광고, 이어지는 길을 빼고 글과 근거의 이름, 주소를 남긴다', async () => {
    await open(`/blog/${POST.slug}`, DESKTOP, { base: withAds.url });
    await page.locator('article .cite').first().click();
    await panel().waitFor();
    await page.emulateMedia({ media: 'print' });
    for (const selector of ['body > header', 'body > footer', 'dialog', '.ad', '.onward', '.next', 'nav']) {
      for (const el of await page.locator(selector).all()) expect(await el.isVisible(), selector).toBe(false);
    }
    const text = await page.locator('main').innerText();
    expect(text).toContain(POST.title);
    expect(text).toContain(`법령 기준일 ${meta.law_date}`);
    expect(text).toContain(`/blog/${POST.slug}`);
    for (const { source } of POST.cites) {
      expect(text).toContain(getSource(source).title);
      expect(text).toContain(getSource(source).url);
    }
    // 네모는 종이에서 체크 칸으로 읽힌다
    expect(await page.locator('article .cite').nth(1).evaluate((el) => getComputedStyle(el, '::before').content)).toBe('none');
    expect(await page.locator('article .cites').first().evaluate((el) => getComputedStyle(el, '::before').content)).toContain('근거');
  });

  test('사연은 머리말과 바로잡음, 면책 문구까지 나온다', async () => {
    await open(`/story/${NOTED[0]!.slug}`);
    await page.emulateMedia({ media: 'print' });
    const text = await page.locator('main').innerText();
    expect(text).toContain(HEAD);
    expect(text).toContain('바로잡음');
    const footer = await page.locator('body > footer').innerText();
    expect(footer).toContain('일반적인 법률 정보이며 법률 자문이 아닙니다.');
    expect(footer).toContain(`법령 기준일 ${meta.law_date}`);
    expect(footer).not.toContain('문의');
    expect(text).toContain(getSource(NOTED[0]!.note!.cites[0]!.source).title);
    expect(await page.locator('main').evaluate((el) => getComputedStyle(el).minHeight)).toBe('0px');
  });
});
