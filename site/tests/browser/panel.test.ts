import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import meta from '../../../corpus/meta.json' with { type: 'json' };
import { launch, serve } from './harness.ts';

const QUOTE = '그 지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다';
const AD_SCRIPT = 'https://t1.daumcdn.net/kas/static/ba.min.js';
const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const FIXTURE = './tests/browser/fixture';
vi.setConfig({ testTimeout: 30_000 });

let browser: Browser;
let plain: Awaited<ReturnType<typeof serve>>;
let withAds: Awaited<ReturnType<typeof serve>>;
let page: Page;

beforeAll(async () => {
  browser = await launch();
  plain = await serve(FIXTURE, { PUBLIC_ASK: 'on' });
  withAds = await serve(FIXTURE, { PUBLIC_ADS: '' });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await plain?.stop();
  await withAds?.stop();
}, 60_000);
afterEach(() => page?.close());

const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const open = async (url: string, viewport = PHONE) => {
  page = await browser.newPage({ viewport });
  await page.goto(url);
};
const cite = (name = '퇴직급여법 제9조제1항') => page.getByRole('link', { name });
const panel = () => page.getByRole('dialog');
const isOpen = () => panel().isVisible();
const isFocused = (name?: string) => cite(name).evaluate((el) => el === document.activeElement);
const squeeze = (text: string) => text.replace(/\s+/g, '');
const marked = async () => squeeze((await page.locator('dialog mark').allTextContents()).join(''));
const seriousProblems = async () => {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const { violations } = await (window as any).axe.run();
    return violations
      .filter(({ impact }: any) => impact === 'serious' || impact === 'critical')
      .map(({ id, nodes }: any) => `${id}: ${nodes[0].html}`);
  });
};

describe.each([
  ['휴대폰', PHONE],
  ['데스크톱', DESKTOP],
])('조문 보기: %s', (_, viewport) => {
  beforeEach(() => open(plain.url, viewport));

  test('근거를 누르면 조문이 열리고 인용한 구절에 표시가 있다', async () => {
    await cite().click();
    expect(await isOpen()).toBe(true);
    expect(await marked()).toBe(squeeze(QUOTE));
    expect(await page.locator('dialog mark').first().isVisible()).toBe(true);
    const text = await panel().innerText();
    expect(text).toContain('근로자퇴직급여 보장법 제9조(퇴직금의 지급 등)');
    expect(text).toContain('2026-09-18 시행');
    expect(text).toContain('③ 근로자가 제2항에 따라');
    expect(await cite().getAttribute('aria-expanded')).toBe('true');
  });

  test('답 문장과 조문 구절에 같은 형광펜을 칠하고, 닫으면 지운다', async () => {
    const color = (selector: string) =>
      page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await color('.claim-text');
    await cite().click();
    expect(await color('.claim-text')).toBe(await color('dialog mark'));
    expect(await color('.claim-text')).not.toBe(before);
    await page.keyboard.press('Escape');
    await panel().waitFor({ state: 'hidden' });
    expect(await color('.claim-text')).toBe(before);
  });

  test('두 항에 걸친 구절도 글자가 같다', async () => {
    await cite('퇴직급여법 제9조제3항').click();
    expect(await marked()).toBe(squeeze('그러하지 아니하다. <신설 2021.4.13, 2026.3.17> ③ 근로자가 제2항에 따라'));
  });

  test.each([
    ['Esc', () => page.keyboard.press('Escape')],
    ['닫기', () => panel().getByRole('button', { name: '닫기' }).click()],
    ['뒤로 가기', () => page.goBack()],
  ])('%s로 닫히고 초점이 누른 곳으로 돌아온다', async (_, close) => {
    // 두 번 해도 같다
    for (let i = 0; i < 2; i++) {
      const address = page.url();
      await cite().focus();
      await page.keyboard.press('Enter');
      expect(await isOpen()).toBe(true);
      expect(page.url()).toBe(address);
      await close();
      await panel().waitFor({ state: 'hidden' });
      await expect.poll(() => isFocused()).toBe(true);
      expect(page.url()).toBe(address);
      expect(await cite().getAttribute('aria-expanded')).toBe('false');
    }
  });

  describe('연달아 닫아도 보던 화면에 남는다', () => {
    beforeEach(async () => {
      // 앞에 다른 화면이 있어야 뒤로 두 번 갔을 때 나가는 것이 보인다
      await page.goto(`${plain.url}/story`);
      await page.goto(plain.url);
      await cite().click();
    });
    const staysHere = async () => {
      await page.waitForTimeout(500);
      expect(page.url()).toBe(`${plain.url}/`);
      expect(await isOpen()).toBe(false);
      expect(await isFocused()).toBe(true);
    };

    test('Esc 두 번', async () => {
      await Promise.all([page.keyboard.press('Escape'), page.keyboard.press('Escape')]);
      await staysHere();
    });

    test.each([0, 60, 120, 200])('닫기를 %ims 사이에 두 번', async (gap) => {
      const box = (await panel().getByRole('button', { name: '닫기' }).boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.click(x, y);
      await page.waitForTimeout(gap);
      await page.mouse.click(x, y);
      await staysHere();
    });

    test('닫기에서 Enter 두 번', async () => {
      await panel().getByRole('button', { name: '닫기' }).focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(100);
      await page.keyboard.press('Enter');
      await staysHere();
    });

    test('한 번에 두 번 불려도', async () => {
      await page.evaluate(() => {
        const close = document.querySelector<HTMLElement>('[data-part="close"]')!;
        for (const x of [10, 300]) close.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x }));
      });
      await staysHere();
    });
  });

  test('닫자마자 다른 근거를 누르면 그 근거가 열려 있다', async () => {
    await cite().click();
    await page.evaluate(() => {
      const press = (el: Element, x: number) =>
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x }));
      press(document.querySelector('[data-part="close"]')!, 10);
      press(document.querySelectorAll('.cite')[1]!, 300);
    });
    await page.waitForTimeout(500);
    expect(await isOpen()).toBe(true);
    expect(await marked()).toContain('③근로자가');
    await page.goBack();
    await panel().waitFor({ state: 'hidden' });
    expect(page.url()).toBe(`${plain.url}/`);
  });

  test('조문을 연 채 다른 화면에 갔다 와도 뒤로 가기를 헛누르지 않는다', async () => {
    await page.goto(`${plain.url}/story`);
    await page.goto(plain.url);
    await cite().click();
    await page.goto(`${plain.url}/story`);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => !!history.state?.article)).toBe(false);
    expect(page.url()).toBe(`${plain.url}/`);
    expect(await isOpen()).toBe(false);
    await page.goBack();
    expect(page.url()).toBe(`${plain.url}/story`);
  });

  test('호와 목은 들여 쓰고, 인용한 목을 이끄는 호와 항까지 진하게 보인다', async () => {
    await cite('주택임대차보호법 제6조의3').click();
    const line = (start: string) =>
      page.locator('.article-text p').filter({ hasText: new RegExp(`^\\s*${start}`) }).first();
    const look = (start: string) =>
      line(start).evaluate((el) => ({ indent: parseFloat(getComputedStyle(el).paddingLeft), color: getComputedStyle(el).color }));
    const [hang, ho, mok, other, next] = await Promise.all(['①', '7\\.', '나\\.', '6\\.', '②'].map(look));
    expect(hang!.indent).toBe(0);
    expect(ho!.indent).toBeGreaterThan(0);
    expect(mok!.indent).toBe(ho!.indent * 2);
    expect([ho!.color, mok!.color]).toEqual([hang!.color, hang!.color]);
    expect(other!.color).not.toBe(hang!.color);
    expect(next!.color).toBe(other!.color);
  });

  test.each([
    ['대법원 2020다237117', '대법원 판례 2020다237117', '2022-04-14 선고, 전문이 아닌 요지', '근로기준법상 근로자에 해당하는지는 계약의 형식보다 근로제공관계의 실질이'],
    ['법제처 해석례 24-0211', '법제처 해석례 24-0211', '2024-06-14 회신, 전문이 아닌 요지', '14일의 기간은 기간말일의 종료로 만료합니다'],
  ])('판례와 해석례도 연다: %s', async (label, title, date, quote) => {
    await cite(label).click();
    expect(await panel().getByRole('heading').innerText()).toBe(title);
    expect(await page.locator('.article-date').innerText()).toBe(date);
    expect(await marked()).toBe(squeeze(quote));
  });

  test('받은 글은 글자로만 넣는다', async () => {
    await page.locator('#raw').click();
    expect(await panel().getByRole('heading').innerText()).toBe('<b>판례</b>');
    expect(await panel().innerText()).toContain('<img src=x onerror=');
    expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
  });

  test('심각한 접근성 문제가 없다', async () => {
    expect(await seriousProblems()).toEqual([]);
    await cite().click();
    await page.waitForTimeout(300); // 열리는 움직임이 끝난 뒤의 색을 본다
    expect(await seriousProblems()).toEqual([]);
  });
});

test('휴대폰에서는 전체 화면이고 뒤의 화면은 쓰지 못한다', async () => {
  await open(plain.url);
  await cite().click();
  await page.waitForTimeout(300);
  expect(await panel().boundingBox()).toEqual({ x: 0, y: 0, ...PHONE });
  expect(await page.evaluate(() => document.querySelector('dialog')!.matches(':modal'))).toBe(true);
});

test('데스크톱에서는 오른쪽 칸이고 본문을 계속 쓸 수 있다', async () => {
  await open(plain.url, DESKTOP);
  await page.mouse.wheel(0, 40);
  await page.waitForTimeout(100);
  const before = await cite().boundingBox();
  await cite().click();
  await page.waitForTimeout(300);
  const box = (await panel().boundingBox())!;
  const main = (await page.locator('main').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(main.x + main.width);
  expect(box.x + box.width).toBe(DESKTOP.width);
  // 본문이 좁아져도 누른 곳은 그 높이에 있다
  expect(Math.abs((await cite().boundingBox())!.y - before!.y)).toBeLessThan(2);

  // 다른 근거를 누르면 내용만 바뀌고, 뒤로 한 번에 닫힌다
  await cite('퇴직급여법 제9조제3항').click();
  expect(await marked()).toContain('③근로자가');
  await page.goBack();
  await panel().waitFor({ state: 'hidden' });
  await expect.poll(() => isFocused('퇴직급여법 제9조제3항')).toBe(true);
});

test('데스크톱에서 본문을 내려 읽다 닫으면 읽던 자리에 남는다', async () => {
  await open(plain.url, DESKTOP);
  await cite().click();
  const reading = page.getByText('읽을거리 30', { exact: true });
  await reading.evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 300));
  const before = (await reading.boundingBox())!.y;
  await page.keyboard.press('Escape');
  await panel().waitFor({ state: 'hidden' });
  await page.waitForTimeout(300);
  expect(Math.abs((await reading.boundingBox())!.y - before)).toBeLessThan(2);
  // 브라우저의 자리 기억은 평소대로 둔다
  expect(await page.evaluate(() => history.scrollRestoration)).toBe('auto');
});

test('데스크톱에서 바닥글까지 내려도 닫기가 보이고, 조문 칸이 바닥글을 덮지 않는다', async () => {
  await open(plain.url, DESKTOP);
  await cite().click();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  const close = (await panel().getByRole('button', { name: '닫기' }).boundingBox())!;
  expect(close.y).toBeGreaterThanOrEqual(0);
  const box = (await panel().boundingBox())!;
  expect(Math.round(Math.abs(box.y))).toBe(0);
  for (const el of await page.getByRole('contentinfo').locator('p, a').all()) {
    const { x, width } = (await el.boundingBox())!;
    expect(x + width).toBeLessThanOrEqual(box.x);
  }
});

test.each([1024, 1280, 1920])('%ipx: 짧은 화면에서 열고 닫아도 화면 높이와 글 자리가 그대로다', async (width) => {
  await open(plain.url, { width, height: 800 });
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.more')) el.remove();
    scrollTo(0, document.documentElement.scrollHeight);
  });
  const look = () =>
    page.evaluate(() => {
      const place = (selector: string) => Math.round(document.querySelector(selector)!.getBoundingClientRect().y);
      return { height: document.documentElement.scrollHeight, cite: place('.cite'), h1: place('h1'), footer: place('footer') };
    });
  const before = await look();
  await cite().click();
  await page.waitForTimeout(300);
  expect((await look()).cite).toBe(before.cite);
  await page.keyboard.press('Escape');
  await panel().waitFor({ state: 'hidden' });
  await expect.poll(look).toEqual(before);
});

test('근거는 체크하는 칸처럼 보이지 않고, 열려 있으면 바탕이 뒤집힌다', async () => {
  await open(plain.url, DESKTOP);
  const look = () =>
    cite().evaluate((el) => {
      const { content, backgroundColor } = getComputedStyle(el, '::before');
      return { mark: content === 'none' ? 'none' : backgroundColor, color: getComputedStyle(el).color };
    });
  const ink = await page.evaluate(() => getComputedStyle(document.body).color);
  expect(await look()).toEqual({ mark: 'none', color: ink });
  expect(await page.locator('.cites').first().evaluate((el) => getComputedStyle(el, '::before').content)).toContain('근거');
  await cite().click();
  expect(await look()).toEqual({ mark: ink, color: 'rgb(255, 255, 255)' });
});

test('형광펜에는 색 말고 밑줄도 있다', async () => {
  await open(plain.url, DESKTOP);
  await cite().click();
  for (const selector of ['dialog mark', '.claim-text']) {
    expect(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).boxShadow)).toContain('0px 2px 0px');
  }
});

test('열어 둔 채 화면 너비가 바뀌면 모양이 따라 바뀐다', async () => {
  await open(plain.url, DESKTOP);
  await cite().click();
  await page.setViewportSize(PHONE);
  await expect.poll(async () => (await panel().boundingBox())!.width).toBe(PHONE.width);
  await page.keyboard.press('Escape');
  await panel().waitFor({ state: 'hidden' });
  await expect.poll(() => isFocused()).toBe(true);
});

test('다시 누를 때도, 앞으로 가기를 해도 깨지지 않는다', async () => {
  await open(plain.url);
  await cite().click();
  await page.goBack();
  await panel().waitFor({ state: 'hidden' });
  await page.goForward();
  await expect.poll(isOpen).toBe(true);
  await page.reload();
  expect(await isOpen()).toBe(false);
  await cite().click();
  await page.keyboard.press('Escape');
  await panel().waitFor({ state: 'hidden' });
});

test('스크립트가 없으면 국가법령정보센터의 그 조문으로 간다', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  page = await context.newPage();
  await page.goto(plain.url);
  expect(decodeURI((await cite().getAttribute('href'))!)).toBe(
    'https://www.law.go.kr/법령/근로자퇴직급여보장법/제9조',
  );
  await context.close();
});

describe('머리와 바닥글', () => {
  const menu = (name: string) => page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link', { name });

  test('휴대폰 첫 화면에 사연, 블로그, 문의로 가는 길이 보인다', async () => {
    await open(plain.url, { width: 320, height: 640 });
    for (const [name, href] of [
      ['법률 사연', '/story'],
      ['블로그', '/blog'],
      ['문의', '/contact'],
    ] as const) {
      expect(await menu(name).isVisible()).toBe(true);
      expect(await menu(name).getAttribute('href')).toBe(href);
    }
    expect(await page.getByText('상담 신청').count()).toBe(0);
    expect(await menu('상황 고르기').count()).toBe(0); // 숨은 링크는 역할로 찾아지지 않는다
    // 글자가 두 줄로 꺾이거나 머리 밖으로 나가지 않는다
    for (const el of await page.locator('header a').filter({ visible: true }).all()) {
      expect((await el.boundingBox())!.height).toBe(44);
    }
    // 머리에서 뺀 둘은 바닥글에 있다
    const footer = page.getByRole('contentinfo');
    expect(await footer.getByRole('link', { name: '상황 고르기' }).isVisible()).toBe(true);
    expect(await footer.getByRole('link', { name: '직접 질문' }).isVisible()).toBe(true);
  });

  test('넓은 화면에는 다섯 개가 모두 보이고 지금 있는 곳을 알린다', async () => {
    await open(`${plain.url}/story`, DESKTOP);
    const names = await page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link').allInnerTexts();
    expect(names).toEqual(['상황 고르기', '직접 질문', '법률 사연', '블로그', '문의']);
    expect(await menu('법률 사연').getAttribute('aria-current')).toBe('page');
    expect(await menu('블로그').getAttribute('aria-current')).toBeNull();
  });

  test('PUBLIC_ASK를 적지 않으면 직접 질문이 어디에도 없다', async () => {
    await open(withAds.url, DESKTOP);
    expect(await page.getByText('직접 질문').count()).toBe(0);
  });

  test('바닥글에 면책 문구, 법령 기준일, 개인정보 안내가 있다', async () => {
    await open(plain.url);
    const footer = page.getByRole('contentinfo');
    const text = await footer.innerText();
    expect(text).toContain('일반적인 법률 정보이며 법률 자문이 아닙니다.');
    expect(text).toContain(`법령 기준일 ${meta.law_date}`);
    expect(await footer.getByRole('link', { name: '개인정보 안내' }).getAttribute('href')).toBe('/privacy');
  });

  test('첫 Tab은 본문 바로 가기다', async () => {
    await open(plain.url);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('본문 바로 가기');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement!.id)).toBe('main');
  });
});

test.each([320, 375, 768, 1023, 1024, 1280, 1920])('%ipx: 가로로 넘치지 않고 누르는 곳이 44px 이상이다', async (width) => {
  await open(plain.url, { width, height: 800 });
  const look = () =>
    page.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll<HTMLElement>('a, button')]
        .filter((el) => el.checkVisibility() && !el.matches('.skip') && el.getBoundingClientRect().height < 44)
        .map((el) => el.textContent),
      tiny: [...document.querySelectorAll<HTMLElement>('body *')]
        .filter((el) => el.checkVisibility() && el.innerText && parseFloat(getComputedStyle(el).fontSize) < 16)
        .map((el) => el.innerText),
    }));
  expect(await look()).toEqual({ over: 0, small: [], tiny: [] });
  await cite().click();
  await page.waitForTimeout(300);
  expect(await look()).toEqual({ over: 0, small: [], tiny: [] });
});

test('근거와 메뉴는 마우스를 올리면 밑줄이 달라진다', async () => {
  await open(plain.url, DESKTOP);
  const thickness = () => cite().evaluate((el) => getComputedStyle(el).textDecorationThickness);
  const before = await thickness();
  await cite().hover();
  expect(await thickness()).not.toBe(before);
  const blog = page.locator('header').getByRole('link', { name: '블로그' });
  const line = () => blog.evaluate((el) => getComputedStyle(el, '::after').backgroundColor);
  const rest = await line();
  await blog.hover();
  expect(await line()).not.toBe(rest);
});

test('움직임을 줄이는 설정이면 움직이지 않는다', async () => {
  await open(plain.url);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await cite().click();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('글꼴은 이 사이트의 이름으로 부른다', async () => {
  await open(plain.url);
  expect(await page.evaluate(() => document.fonts.ready.then((fonts) => [...fonts].map((font) => font.family)))).toEqual([
    expect.stringMatching(/^"?LawBot Sans"?$/),
  ]);
  expect(await page.evaluate(() => document.fonts.check('16px "LawBot Sans"', '퇴직금'))).toBe(true);
});

describe('광고', () => {
  /** 만들어졌다가 숨은 것이지, 처음부터 없던 것이 아니다 */
  const adIsGone = async () => {
    expect(await page.locator('aside.ad').count()).toBe(1);
    await page.locator('aside.ad').waitFor({ state: 'hidden' });
  };

  test('끄면 아무것도 만들지 않는다', async () => {
    const html = fs.readFileSync(path.join(plain.outDir, 'story.html'), 'utf8');
    expect(html).not.toMatch(/daumcdn|kakao_ad_area/);
    await open(`${plain.url}/story`);
    expect(await page.getByText('광고', { exact: true }).count()).toBe(0);
  });

  test('켜도 광고를 넣지 않은 화면에는 광고 코드가 없다', () => {
    expect(fs.readFileSync(path.join(withAds.outDir, 'index.html'), 'utf8')).not.toMatch(/daumcdn|kakao_ad_area/);
  });

  test('자리를 미리 비우고 광고라고 표시한다', async () => {
    page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(AD_SCRIPT, async (route) => {
      await held;
      await route.fulfill({ contentType: 'text/javascript', body: '' });
    });
    await page.goto(`${withAds.url}/story`, { waitUntil: 'domcontentloaded' });
    const ad = page.getByRole('complementary', { name: '광고' });
    const height = (await ad.boundingBox())!.height;
    expect(height).toBeGreaterThanOrEqual(250);
    expect((await ad.boundingBox())!.x).toBe(10); // 화면 320px에 폭 300px
    expect(await page.locator('ins.kakao_ad_area').getAttribute('data-ad-unit')).toBe('DAN-lJv0UFXMhOFUlRhD');
    release();
    await page.waitForLoadState('load');
    expect((await ad.boundingBox())!.height).toBe(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });

  test('넓은 화면에서는 본문과 왼쪽 선이 같다', async () => {
    page = await browser.newPage({ viewport: DESKTOP });
    await page.route(AD_SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.goto(`${withAds.url}/story`);
    const left = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().left);
    expect(await left('aside.ad')).toBe(await left('h1'));
  });

  test('스크립트가 막히면 자리를 없애고 오류를 내지 않는다', async () => {
    page = await browser.newPage({ viewport: PHONE });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      // 막힌 요청을 브라우저가 스스로 적는 한 줄은 화면 코드로 없앨 수 없다
      if (message.type() === 'error' && message.location().url !== AD_SCRIPT) errors.push(message.text());
    });
    await page.route(AD_SCRIPT, (route) => route.abort('blockedbyclient'));
    await page.goto(`${withAds.url}/story`);
    await adIsGone();
    expect(await page.getByText('본문입니다.').isVisible()).toBe(true);
    expect(errors).toEqual([]);
  });

  test('보여 줄 광고가 없으면 자리를 없앤다', async () => {
    page = await browser.newPage({ viewport: PHONE });
    // 광고 스크립트는 못 채우면 data-ad-onfail에 적힌 이름의 함수를 부른다
    const body = `const ins = document.querySelector('ins.kakao_ad_area'); window[ins.dataset.adOnfail](ins);`;
    await page.route(AD_SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body }));
    await page.goto(`${withAds.url}/story`);
    await adIsGone();
  });
});
