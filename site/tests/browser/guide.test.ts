import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { nextQuestion, openResults, pickResult, type Guide } from '../../src/lib/guide.ts';
import { getSource } from '../../src/lib/laws.ts';
import { launch, serve } from './harness.ts';

// 안내 자료는 내용이 바뀔 수 있어 특정 문장에 기대지 않고 자료에서 읽어 견준다
const DIR = path.join(import.meta.dirname, '../../src/content/guides');
const guides = fs
  .readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file): Guide => JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')));
const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const SIZES = [
  ['휴대폰', PHONE],
  ['데스크톱', DESKTOP],
] as const;
vi.setConfig({ testTimeout: 60_000 });

let browser: Browser;
let site: Awaited<ReturnType<typeof serve>>;
let page: Page;

beforeAll(async () => {
  browser = await launch();
  site = await serve('./src', { PUBLIC_ASK: 'on' });
}, 180_000);
afterAll(async () => {
  await browser?.close();
  await site?.stop();
}, 60_000);
afterEach(() => page?.close());

const open = async (address: string, viewport: { width: number; height: number } = PHONE, javaScriptEnabled = true, base = site.url) => {
  page = await browser.newPage({ viewport, javaScriptEnabled });
  await page.goto(base + address);
};
const squeeze = (text: string) => text.replace(/\s+/g, '');
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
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
/** 보이는데 44px보다 작은 단추와 링크 */
const smallTargets = () =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main a, main button, main summary, main textarea')]
      .filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 44)
      .map((el) => el.outerHTML.slice(0, 120)),
  );

const question = () => page.locator('.q:visible');
const result = () => page.locator('.result[open]');
/** 자판으로 고른다. 마우스와 손가락은 화면이 바뀐 직후의 누름을 삼키므로 따로 시험한다. */
const choose = (index: number) => question().locator('.option').nth(index).press('Enter');
const depth = () => page.evaluate(() => history.state?.depth ?? 0);
const passed = () => page.locator('.trail .answer:visible');
const asks = async (guide: Guide, id: string) =>
  expect.poll(() => question().locator('h2').innerText()).toBe(guide.questions.find((q) => q.id === id)!.text);

/** index번째 보기만 골랐을 때 묻는 질문, 답, 결과 */
function walk(guide: Guide, pick: (options: number, id: string) => number) {
  const answers: Record<string, string> = {};
  const steps: { id: string; index: number }[] = [];
  for (let q = nextQuestion(guide, answers); q; q = nextQuestion(guide, answers)) {
    const index = pick(q.options.length, q.id);
    steps.push({ id: q.id, index });
    answers[q.id] = q.options[index]!.value;
  }
  return { answers, steps, result: openResults(guide.results, answers)[0]! };
}
const first = () => 0;
const show = async (guide: Guide, viewport: { width: number; height: number } = PHONE) => {
  await open(`/guide/${guide.slug}`, viewport);
  const route = walk(guide, first);
  for (const { id, index } of route.steps) {
    await asks(guide, id);
    await choose(index);
  }
  await result().waitFor();
  return route;
};
/** 질문을 셋 다 묻는 안내 */
const long = guides.find((guide) => walk(guide, first).steps.length === 3)!;

/** 첫 화면에서 보이는 안내의 주소 */
const situations = () =>
  page
    .locator('main a[href^="/guide/"]')
    .evaluateAll((all) => all.filter((el) => el.checkVisibility()).map((el) => el.getAttribute('href')!).toSorted());
const everyGuide = guides.map(({ slug }) => `/guide/${slug}`).toSorted();
const expand = async () => {
  for (const summary of await page.locator('.area summary').all()) await summary.click();
};

describe('첫 화면', () => {
  test.each(SIZES)('네 분야가 먼저 보이고 나머지 안내는 펼친다: %s', async (_, viewport) => {
    await open('/', viewport);
    expect(await page.locator('.area').evaluateAll((all) => all.map((el) => el.querySelectorAll(':scope > ul a').length))).toEqual([3, 2, 2, 2]);
    expect(await situations()).toHaveLength(9);
    // 접힌 안내도 HTML에는 있다
    expect((await page.locator('main a[href^="/guide/"]').evaluateAll((all) => all.map((el) => el.getAttribute('href')!))).toSorted()).toEqual(everyGuide);
    const bottom = viewport === PHONE ? (await box('.dock')).y : viewport.height;
    const seen = async (selector: string) =>
      page.locator(selector).evaluateAll((all, limit) => all.filter((el) => el.getBoundingClientRect().bottom <= limit).length, bottom);
    if (viewport === DESKTOP) expect(await seen('.area > ul a')).toBe(9);
    else expect(await seen('.area > h2')).toBeGreaterThanOrEqual(3);

    // 자판으로 펼치고 접는다. 단추 이름에 개수와 분야가 있다.
    const more = page.locator('.area summary').first();
    const hidden = guides.filter(({ area }) => area === 'labor').length - 3;
    expect(await more.innerText()).toMatch(new RegExp(`일터 상황\\s*${hidden}개 더 보기`));
    await more.focus();
    await page.keyboard.press('Enter');
    expect(await situations()).toHaveLength(9 + hidden);
    expect(await more.innerText()).toMatch(/일터 상황\s*접기/);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement!.closest('.area:first-of-type details li:first-child'))).toBe(true);
    await more.click();
    await expand();
    expect(await situations()).toEqual(everyGuide);
    expect(await overflow()).toBe(0);
    expect(await smallTargets()).toEqual([]);
    expect(await seriousProblems()).toEqual([]);
  });

  test('이름표와 더 보기가 좁은 화면에서도 겹치지 않는다', async () => {
    for (const width of [320, 359, 360, 375, 640, 900]) {
      await open('/', { width, height: 800 });
      const gaps = await page.locator('.area').evaluateAll((all) =>
        all.map((el) => el.querySelector('summary')!.getBoundingClientRect().left - el.querySelector('h2')!.getBoundingClientRect().right),
      );
      expect(Math.min(...gaps), `${width}px`).toBeGreaterThanOrEqual(8);
      await page.close();
    }
  });

  test.each(SIZES)('직접 질문으로 갈 수 있다: %s', async (_, viewport) => {
    await open('/', viewport);
    const links = page.locator('main a[href^="/guide/"]');
    expect(await overflow()).toBe(0);
    expect(await smallTargets()).toEqual([]);
    expect(await seriousProblems()).toEqual([]);
    if (viewport === PHONE) {
      const situation = (await links.first().boundingBox())!;
      const dock = await box('.dock');
      expect(situation.y + situation.height).toBeLessThan(dock.y);
      expect(dock.y + dock.height).toBeLessThanOrEqual(812);
      await page.locator('.dock a').click();
    } else {
      expect(await page.locator('main textarea').isVisible()).toBe(true);
      await page.locator('main textarea').fill('전세 보증금은 언제 받나요?');
      await page.getByRole('button', { name: '질문하기' }).click();
    }
    await page.waitForURL(`${site.url}/ask`);
    if (viewport === DESKTOP) {
      await page.getByText('적은 질문을 옮겨 왔습니다.').waitFor();
      expect(await page.locator('#question').inputValue()).toBe('전세 보증금은 언제 받나요?');
    }
  });

  test.each(SIZES.flatMap(([name, viewport]) => [
    [name, viewport, false],
    [`${name}, 모두 펼침`, viewport, true],
  ] as const))('네 분야의 선이 머리에서 내려와 이름표에 닿는다: %s', async (_, viewport, all) => {
    await open('/', viewport);
    if (all) await expand();
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(1200);
    const lines = await page.locator('.line').evaluateAll((all) =>
      all.map((el) => {
        const tag = el.nextElementSibling!.querySelector('h2')!;
        const [a, b, top] = [el.getBoundingClientRect(), tag.getBoundingClientRect(), document.querySelector('header')!.getBoundingClientRect()];
        return {
          fromHeader: Math.abs(a.top - top.bottom) < 1,
          toTag: Math.abs(a.right - b.left) < 1 && a.bottom > b.top && a.bottom < b.bottom,
          sameColor: getComputedStyle(el).borderLeftColor === getComputedStyle(tag).backgroundColor,
        };
      }),
    );
    expect(lines).toEqual(Array(4).fill({ fromHeader: true, toTag: true, sameColor: true }));
  });

  test('스크립트가 없어도 상황을 고를 수 있다', async () => {
    await open('/', DESKTOP, false);
    expect(await page.locator('main textarea').isVisible()).toBe(false);
    expect(await page.locator('main a[href="/ask"]:visible').count()).toBe(1);
    await expand();
    expect(await situations()).toEqual(everyGuide);
    await page.locator('main details a[href^="/guide/"]').last().click();
    await page.waitForURL(/\/guide\//);
  });

  test.each([320, 375, 640, 768, 899, 900, 1024, 1280, 1920])('%ipx에서 옆으로 넘치지 않는다', async (width) => {
    await open('/', { width, height: 800 });
    expect(await overflow()).toBe(0);
    await page.goto(`${site.url}/guide/${long.slug}`);
    expect(await overflow()).toBe(0);
    for (const { index } of walk(long, first).steps) await choose(index);
    expect(await overflow()).toBe(0);
  });
});

describe.each(SIZES)('안내: %s', (_, viewport) => {
  test('질문이 하나씩 나오고 진행 정도와 이전이 있다', async () => {
    const { steps } = walk(long, first);
    await open(`/guide/${long.slug}`, viewport);
    for (const [i, { id, index }] of steps.entries()) {
      await asks(long, id);
      expect(await question().count()).toBe(1);
      expect(await page.getByText(`질문 ${long.questions.length}개 중 ${i + 1}번째`).filter({ visible: true }).count()).toBe(1);
      // 지나온 답이 선 위에 쌓인다
      expect(await passed().count()).toBe(i);
      if (i > 0) {
        const { id: before, index: chosen } = steps[i - 1]!;
        expect(await passed().last().innerText()).toContain(long.questions.find((q) => q.id === before)!.options[chosen]!.label);
        expect(await question().getByRole('button', { name: '이전 질문' }).isVisible()).toBe(true);
      }
      expect(await smallTargets()).toEqual([]);
      expect(await seriousProblems()).toEqual([]);
      await choose(index);
    }
    await result().waitFor();
    expect(await question().count()).toBe(0);
    expect(page.url()).toBe(`${site.url}/guide/${long.slug}`);
    expect(await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])).toEqual(['{}', '{}']);
    const state = JSON.stringify(await page.evaluate(() => history.state));
    for (const q of long.questions) expect(state).not.toContain(q.id);
  });

  test('이전과 뒤로 가기는 앞 질문, 앞으로 가기는 다시 결과', async () => {
    const { steps } = await show(long, viewport);
    await page.goBack();
    await asks(long, steps[2]!.id);
    await question().getByRole('button', { name: '이전 질문' }).click();
    await asks(long, steps[1]!.id);
    // 골랐던 보기에 표시가 있다
    expect(await question().locator('.option[aria-pressed="true"]').count()).toBe(1);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.goForward();
    await asks(long, steps[2]!.id);
    await page.goForward();
    await result().waitFor();
    for (let i = 0; i < 3; i++) await page.goBack();
    await asks(long, steps[0]!.id);
  });

  test('두 번 누르거나 다른 보기를 빠르게 이어 눌러도 한 질문만 답한다', async () => {
    for (const guide of guides) {
      const [first] = guide.questions;
      await open(`/guide/${guide.slug}`, viewport);
      const spots = await Promise.all([0, 1].map(async (i) => (await question().locator('.option').nth(i).boundingBox())!));
      const middle = ({ x, y, width, height }: (typeof spots)[number]) => [x + width / 2, y + height / 2] as const;
      await page.mouse.dblclick(...middle(spots[0]!));
      await page.waitForTimeout(80);
      expect(await depth(), guide.slug).toBe(1);
      expect(await page.locator('dialog').isVisible(), guide.slug).toBe(false);
      expect(page.url(), guide.slug).toBe(`${site.url}/guide/${guide.slug}`);

      await page.reload();
      await asks(guide, first!.id);
      await page.mouse.click(...middle(spots[0]!));
      await page.mouse.click(...middle(spots[1]!));
      await page.waitForTimeout(80);
      expect(await depth(), guide.slug).toBe(1);
      expect(await passed().first().innerText(), guide.slug).toContain(first!.options[0]!.label);
      await page.close();
    }
  }, 240_000);

  test('이전 질문과 고치기를 두 번 눌러도 한 번만 움직이고, 잠시 뒤에는 다시 눌린다', async () => {
    const { steps } = walk(long, first);
    await open(`/guide/${long.slug}`, viewport);
    await choose(0);
    await choose(0);
    await question().getByRole('button', { name: '이전 질문' }).dblclick();
    await asks(long, steps[1]!.id);
    await page.waitForTimeout(600);
    expect(await depth()).toBe(1);
    await question().locator('.option').first().click();
    await asks(long, steps[2]!.id);
    await page.waitForTimeout(600);
    await question().locator('.option').first().click();
    await result().waitFor();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: '고치기' }).filter({ visible: true }).first().dblclick();
    await asks(long, steps[0]!.id);
    await page.waitForTimeout(100);
    expect(await depth()).toBe(0);
  });

  test('자판으로는 기다리지 않고 바로 고를 수 있다', async () => {
    await open(`/guide/${long.slug}`, viewport);
    await page.evaluate(() => {
      for (let option; (option = document.querySelector<HTMLElement>('.question:not([hidden]) .option')); ) option.click();
    });
    await result().waitFor();
    expect(await depth()).toBe(3);
  });

  test('본문 바로 가기를 써도 고른 답이 그대로다', async () => {
    const { steps } = walk(long, first);
    const skip = async () => {
      await page.locator('.skip').focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('main');
    };
    await open(`/guide/${long.slug}`, viewport);
    await choose(0);
    await asks(long, steps[1]!.id);
    await skip();
    await asks(long, steps[1]!.id);
    expect(await passed().count()).toBe(1);
    await choose(0);
    await choose(0);
    await result().waitFor();
    const index = await result().getAttribute('data-index');
    await skip();
    expect(await result().getAttribute('data-index')).toBe(index);
    expect(await passed().count()).toBe(3);
    await page.goBack();
    await asks(long, steps[2]!.id);
  });

  test('새로고침하면 첫 질문부터', async () => {
    const { steps } = await show(long, viewport);
    await page.reload();
    await asks(long, steps[0]!.id);
    await page.waitForTimeout(300);
    expect(await page.locator('.trail .answer:visible').count()).toBe(0);
    await choose(0);
    await asks(long, steps[1]!.id);
  });

  test('고른 답을 고치면 다른 답은 그대로 두고 결과가 바뀐다', async () => {
    // 첫 답만 바꿨을 때 결과가 달라지는 안내를 자료에서 찾는다
    const change = guides
      .flatMap((guide) => guide.questions[0]!.options.map((_, index) => ({ guide, index })))
      .find(({ guide, index }) => {
        const [a, b] = [walk(guide, first), walk(guide, (_, id) => (id === guide.questions[0]!.id ? index : 0))];
        return a.result !== b.result && a.steps.length > 1 && b.steps.length === a.steps.length;
      })!;
    const { steps } = await show(change.guide, viewport);
    const before = await result().getAttribute('data-index');
    await page.getByRole('button', { name: '고치기' }).filter({ visible: true }).first().click();
    await asks(change.guide, steps[0]!.id);
    await choose(change.index);
    await result().waitFor();
    const { answers } = walk(change.guide, (_, id) => (id === steps[0]!.id ? change.index : 0));
    expect(await result().getAttribute('data-index')).toBe(String(change.guide.results.indexOf(pickOnly(change.guide, answers))));
    expect(await result().getAttribute('data-index')).not.toBe(before);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H2');
  });

  test('결과는 결론, 할 일, 기한, 근거, 직접 묻기 순서다', async () => {
    const { result: expected } = await show(long, viewport);
    expect(await result().locator('h2').allInnerTexts()).toEqual(['결론', '지금 할 일', '언제까지인가요', '근거', '더 물어보기', '비슷한 사연'].slice(0, long.related.length ? 6 : 5));
    expect(squeeze(await result().locator('.slab').innerText())).toContain(squeeze(expected.conclusion[0]!.text));
    expect(await result().locator('.steps > li h3').allInnerTexts()).toEqual(expected.steps.map(({ title }) => title));
    expect(await result().locator('.time > li h3').allInnerTexts()).toEqual(expected.deadlines.map(({ at }) => at));
    // 펼치지 않아도 할 일의 핵심과 기한이 모두 보인다
    for (const { body } of [...expected.steps, ...expected.deadlines])
      for (const { text } of body) expect(await result().getByText(text, { exact: true }).first().isVisible()).toBe(true);
    // 접어 둔 예외와 조건은 눌러서 펼친다
    const steps = result().locator('.steps > li');
    for (const [i, { more = [] }] of expected.steps.entries()) {
      const texts = more.map(({ text }) => steps.nth(i).getByText(text, { exact: true }));
      expect(await steps.nth(i).locator('summary').count()).toBe(more.length > 0 ? 1 : 0);
      for (const item of texts) expect(await item.isVisible()).toBe(false);
      if (more.length > 0) await steps.nth(i).locator('summary').click();
      for (const item of texts) expect(await item.isVisible()).toBe(true);
    }
    const text = await result().innerText();
    expect(text).toContain('일반적인 법률 정보이며 법률 자문이 아닙니다.');
    expect(text).toContain('변호사가 검토하지 않은 정보입니다.');
    expect(text).toMatch(/법령 기준일 \d{4}-\d{2}-\d{2}/);
    for (const href of ['/ask', '/contact#wrong', ...expected.help.map((tel) => `tel:${tel}`), ...long.related.map((slug) => `/story/${slug}`)])
      expect(await result().locator(`a[href="${href}"]`).count(), href).toBe(1);
    expect(await smallTargets()).toEqual([]);
    expect(await seriousProblems()).toEqual([]);
  });

  test('선이 머리에서 결론을 지나 마지막 기한까지 끊기지 않고, 결론은 분야 색 판이다', async () => {
    await show(long, viewport);
    await page.waitForTimeout(500);
    const found = await page.evaluate(() => {
      const probe = document.createElement('i');
      probe.style.background = 'var(--line)';
      document.body.append(probe);
      const area = getComputedStyle(probe).backgroundColor;
      // 화면을 위에서부터 훑어 선이 지나는 자리에 분야 색이나 역, 흰 판이 아닌 곳이 있는지 본다
      const x = document.querySelector('.trail')!.getBoundingClientRect().left + 14;
      const last = document.querySelector('.result[open] .time > li:last-child')!.getBoundingClientRect().top + scrollY;
      const slab = getComputedStyle(document.querySelector('.result[open] .slab')!).backgroundColor;
      return { x, last, area, sameSlab: slab === area, header: document.querySelector('header')!.getBoundingClientRect().bottom };
    });
    expect(found.sameSlab).toBe(true);
    // 선이 지나는 세로 한 줄의 색을 그림에서 읽는다
    const shot = await page.screenshot({ fullPage: true, clip: { x: Math.round(found.x), y: 0, width: 1, height: Math.ceil(found.last) } });
    const colors = await page.evaluate(async (png) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const context = new OffscreenCanvas(1, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, 1, image.height);
      return Array.from({ length: image.height }, (_, y) => `rgb(${data[y * 4]}, ${data[y * 4 + 1]}, ${data[y * 4 + 2]})`);
    }, shot.toString('base64'));
    const floor = 'rgb(233, 237, 236)';
    // 데스크톱에서는 마지막 역에 가기 전에 오른쪽으로 굽으므로 "언제까지인가요"의 역까지 본다
    const end = viewport === PHONE ? found.last : (await box('.result[open] .deadlines > h2')).y;
    expect(colors.slice(Math.ceil(found.header) + 1, Math.floor(end)).filter((value) => value === floor)).toEqual([]);
    expect(colors).toContain(found.area);
    const stations = await page.locator('.result[open] .time > li').evaluateAll((all) => all.map((li) => getComputedStyle(li, '::after').borderRadius));
    expect(stations.at(-1)).toBe('0px');
    expect(stations.slice(0, -1).every((radius) => radius === '50%')).toBe(true);
    if (viewport === DESKTOP) {
      // 결론 판으로 굽어 들어간 선과 기한의 길이 된 선
      const joined = await page.evaluate(() => {
        const trail = document.querySelector('.trail')!;
        const branch = getComputedStyle(trail, '::after');
        const slab = document.querySelector('.result[open] .slab')!.getBoundingClientRect();
        const { left, bottom } = trail.getBoundingClientRect();
        return Math.abs(left + parseFloat(branch.left) + parseFloat(branch.width) - slab.left) < 1 && bottom - parseFloat(branch.bottom) < slab.bottom;
      });
      expect(joined).toBe(true);
    }
  });

  test('근거를 누르면 조문이 열리고, 닫으면 다시 그리지 않아 초점이 그 자리로 돌아온다', async () => {
    await show(long, viewport);
    const cite = result().locator('.slab .cite').first();
    const quotes: string[] = JSON.parse((await cite.getAttribute('data-quotes'))!);
    await cite.click();
    const position = await cite.evaluate((el) => el.getBoundingClientRect().top);
    const marks = squeeze((await page.locator('dialog mark').allTextContents()).join(''));
    expect(quotes.map(squeeze).every((quote) => marks.includes(quote))).toBe(true);
    await page.goBack();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await expect.poll(() => cite.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await result().count()).toBe(1);
    expect(Math.abs((await cite.evaluate((el) => el.getBoundingClientRect().top)) - position)).toBeLessThan(2);
  });

  test('조문을 연 채로 답을 고칠 수 있다', async () => {
    if (viewport === PHONE) return; // 휴대폰에서는 조문이 화면을 덮는다
    const { steps } = await show(long, viewport);
    await result().locator('.slab .cite').first().click();
    await page.getByRole('button', { name: '고치기' }).filter({ visible: true }).first().click();
    await asks(long, steps[0]!.id);
    await page.waitForTimeout(300);
    expect(await page.locator('dialog').isVisible()).toBe(false);
    expect(await question().count()).toBe(1);
  });

  test('스크립트가 없으면 모든 결과가 조건과 함께 접힌 목록으로 읽힌다', async () => {
    await open(`/guide/${long.slug}`, viewport, false);
    expect(await page.locator('.q:visible').count()).toBe(0);
    const summaries = page.locator('.result > summary:visible');
    expect(await summaries.count()).toBe(long.results.length);
    const [id, values] = Object.entries(long.results[0]!.when)[0]!;
    const { text, options } = long.questions.find((q) => q.id === id)!;
    expect(await summaries.first().innerText()).toContain(text);
    expect(await summaries.first().innerText()).toContain(options.find(({ value }) => value === values[0])!.label);
    const step = page.locator('.result').first().getByText(long.results[0]!.steps[0]!.title, { exact: true });
    expect(await step.isVisible()).toBe(false);
    await summaries.first().click();
    expect(await step.isVisible()).toBe(true);
    expect(await page.locator('main button:visible').count()).toBe(0);
    expect(await overflow()).toBe(0);
  });
});

test('안내 20개 모두 결과까지 가고, 인쇄하면 접어 둔 예외와 조건이 펼쳐져 나온다', async () => {
  expect(guides.flatMap(({ results }) => results).some(({ steps }) => steps.some(({ more }) => more?.length))).toBe(true);
  for (const guide of guides) {
    const { result: expected } = await show(guide);
    await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });
    const printed = squeeze(await page.locator('main').innerText());
    for (const p of expected.steps.flatMap(({ body, more = [] }) => [...body, ...more])) expect(printed).toContain(squeeze(p.text));
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    expect(await result().locator('.steps .more[open]').count()).toBe(0);
    expect(await result().getAttribute('data-index'), guide.slug).toBe(String(guide.results.indexOf(expected)));
    expect(await overflow(), guide.slug).toBe(0);
    await page.close();
  }
}, 240_000);

test('인쇄에는 메뉴가 빠지고 고른 답, 펼친 설명, 인용한 조항이 들어간다', async () => {
  const { result: expected, steps } = await show(long, DESKTOP);
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  for (const selector of ['body > header', 'body > footer', 'dialog', 'main button', 'main a[href="/ask"]'])
    expect(await page.locator(`${selector}:visible`).count(), selector).toBe(0);
  const text = squeeze(await page.locator('main').innerText());
  expect(text).toContain(squeeze(long.title));
  for (const { id, index } of steps) expect(text).toContain(squeeze(long.questions.find((q) => q.id === id)!.options[index]!.label));
  expect(text).toContain(squeeze('일반적인 법률 정보이며 법률 자문이 아닙니다.'));
  for (const { more = [] } of expected.steps) for (const p of more) expect(text).toContain(squeeze(p.text));

  const paragraphs = [...expected.conclusion, ...[...expected.steps, ...expected.deadlines].flatMap(({ body }) => body), ...expected.steps.flatMap(({ more = [] }) => more)];
  const cited = [...new Set(paragraphs.flatMap(({ cites }) => cites.map(({ source }) => source)))];
  const shown = await page.locator('.sources article:visible h3').allInnerTexts();
  expect(shown.map(squeeze).toSorted()).toEqual(cited.map((id) => squeeze(getSource(id).title)).toSorted());
  // 근거마다 시행일이 있고, 인용한 구절은 모두 있고, 인용하지 않은 줄은 빠지고 줄였다고 적는다
  const quotes = paragraphs.flatMap(({ cites }) => cites);
  for (const [i, article] of (await page.locator('.sources article:visible').all()).entries()) {
    const id = cited.find((source) => squeeze(getSource(source).title) === squeeze(shown[i]!))!;
    const { text: original, date } = getSource(id);
    const full = original.replace(/ ?<(개정|신설|\d{4}\.)[^>]*>/g, '');
    const printed = squeeze(await article.innerText());
    expect(printed).toContain(squeeze(date));
    const kept = full.split('\n').filter((line) => printed.includes(squeeze(line)));
    const whole = squeeze(kept.join(''));
    for (const { source, quote } of quotes) if (source === id) expect(whole, `${id} ${quote}`).toContain(squeeze(quote));
    expect(printed.includes('(줄임)'), id).toBe(kept.length < full.split('\n').length);
    // 남긴 호는 그것을 이끄는 줄과 함께 있다
    if (kept.some((line) => line.startsWith(' '))) expect(kept[0]).not.toMatch(/^ /);
  }
  // 인용한 구절에 밑줄이 있다
  expect(await page.locator('.sources article:visible mark').count()).toBeGreaterThanOrEqual(cited.length);
  expect(await countPages()).toBeLessThanOrEqual(3);
});

const countPages = async () =>
  (await page.pdf({ preferCSSPageSize: true })).toString('latin1').match(/\/Type\s*\/Page\b/g)!.length;

/**
 * PDF에서 다른 글자 위에 찍힌 낱말. poppler(pdftotext)가 있어야 한다.
 * pdftotext가 주는 칸은 글꼴의 위아래 여백까지 담아 줄 간격보다 높다. 이 글꼴에서 글자가 실제로 찍히는 가운데만 견준다.
 */
function overprinted(file: string): string[] {
  // 표준 입력으로 넘기면 pdftotext가 가끔 멈춘다
  const html = execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return html.split('<page ').slice(1).flatMap((page, i) => {
    const words = [...page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)<\/word>/g)].map((found) => {
      const [left, top, right, bottom] = found.slice(1, 5).map(Number) as [number, number, number, number];
      return { left, right, top: top + (bottom - top) * 0.36, bottom: top + (bottom - top) * 0.78, text: found[5]! };
    });
    const hit = (a: (typeof words)[number], b: typeof a) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    return words.flatMap((a, n) => words.slice(n + 1).filter((b) => hit(a, b)).map((b) => `${i + 1}쪽 ${a.text} / ${b.text}`));
  });
}

test.each(guides.map((guide) => [guide.slug, guide] as const))('모든 결과를 PDF로 뽑아도 글자가 겹치지 않는다: %s', async (_, guide) => {
  const all = guide.questions.reduce<Record<string, string>[]>((some, q) => some.flatMap((a) => q.options.map(({ value }) => ({ ...a, [q.id]: value }))), [{}]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lawbot-pdf-'));
  try {
    const found: string[] = [];
    for (const [i, expected] of guide.results.entries()) {
      const answers = all.find((a) => pickResult(guide, a) === expected)!;
      await page?.close();
      await open(`/guide/${guide.slug}`, DESKTOP);
      while ((await question().count()) > 0) {
        const id = (await question().getAttribute('data-question'))!;
        await question().locator(`[data-value="${answers[id]}"]`).press('Enter');
      }
      expect(await result().getAttribute('data-index')).toBe(String(i));
      const file = path.join(dir, `${i}.pdf`);
      await page.pdf({ path: file, preferCSSPageSize: true });
      found.push(...overprinted(file).map((words) => `${i}번 결과 ${words}`));
    }
    expect(found).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}, 120_000);

test('인쇄 창이 뜨지 않으면 다른 길을 알려 주고, 그 말은 종이에 나오지 않는다', async () => {
  await show(long);
  const press = (opens: boolean) =>
    page.evaluate((opens) => {
      window.print = () => void (opens && dispatchEvent(new Event('beforeprint')));
      document.querySelector<HTMLElement>('.result[open] [data-print]')!.click();
    }, opens);
  const help = result().getByRole('status').filter({ hasText: '‘공유’에서 ‘프린트’나 ‘인쇄’를 고르세요' });
  await press(true);
  await page.waitForTimeout(1300);
  expect(await help.count()).toBe(0);
  // iPhone에서 Safari의 뒤로 단추를 쓴 뒤에는 요청이 말없이 버려진다
  await press(false);
  await help.waitFor();
  expect((await help.boundingBox())!.y).toBeLessThan(PHONE.height * 0.75);
  await page.emulateMedia({ media: 'print' });
  expect(await help.isVisible()).toBe(false);
  await page.emulateMedia({ media: 'screen' });
  // 다시 눌러 창이 뜨면 사라진다
  await press(true);
  expect(await help.count()).toBe(0);
});

test('질문 도중이나 뒤로 간 뒤 인쇄하면 결론 없이 다 답하라는 말만 나온다', async () => {
  const onlyMessage = async () => {
    await page.emulateMedia({ media: 'print' });
    expect(await page.locator('main').innerText()).toContain('질문에 모두 답한 뒤 인쇄하세요');
    expect(await page.locator('.slab:visible, .steps:visible, .time:visible, .sources:visible').count()).toBe(0);
    expect(await countPages()).toBe(1);
    await page.emulateMedia({ media: 'screen' });
    expect(await page.getByText('질문에 모두 답한 뒤 인쇄하세요').isVisible()).toBe(false);
  };
  await open(`/guide/${long.slug}`, DESKTOP);
  await onlyMessage();
  await choose(0);
  await onlyMessage();
  await choose(0);
  await choose(0);
  await result().waitFor();
  await page.emulateMedia({ media: 'print' });
  expect(await page.getByText('질문에 모두 답한 뒤 인쇄하세요').isVisible()).toBe(false);
  await page.emulateMedia({ media: 'screen' });
  await page.goBack();
  await question().waitFor();
  await onlyMessage();
});

test('스크립트 없이 인쇄하면 모든 결과가 조건과 함께 나온다', async () => {
  await open(`/guide/${long.slug}`, DESKTOP, false);
  // 몇 개를 펼쳐 두었어도 같다
  for (const i of [0, 2]) await page.locator('.result > summary').nth(i).click();
  await page.emulateMedia({ media: 'print' });
  for (const [i, { conclusion }] of long.results.entries()) {
    const item = page.locator('.result').nth(i);
    expect(await item.locator('> summary').isVisible(), `${i}`).toBe(true);
    expect(squeeze(await item.locator('.slab').innerText()), `${i}`).toContain(squeeze(conclusion[0]!.text));
  }
  expect(await page.locator('.sources article:visible').count()).toBeGreaterThan(0);
  expect(await page.getByText('질문에 모두 답한 뒤 인쇄하세요').isVisible()).toBe(false);
});

test('스크립트 파일을 못 받았어도 인쇄한 결론마다 조건이 있다', async () => {
  page = await browser.newPage({ viewport: DESKTOP });
  await page.route('**/*.js', (route) => route.abort());
  await page.goto(`${site.url}/guide/${long.slug}`);
  expect(await page.locator('.guide').getAttribute('data-state')).toBeNull();
  await page.emulateMedia({ media: 'print' });
  expect(await page.locator('.result .slab:visible').count()).toBe(long.results.length);
  expect(await page.locator('.result > summary:visible').count()).toBe(long.results.length);
});

test('인쇄에는 예외의 각 호가 함께 나오고, 근거 앞에 빈 네모가 없다', async () => {
  const guide = guides.find(({ slug }) => slug === 'jeonse-increase')!;
  const ID = '주택임대차보호법 제6조의3';
  const at = guide.results.findIndex((r) => JSON.stringify(r).includes('"그러하지 아니하다') || JSON.stringify(r).includes(ID));
  // 그 결과로 가는 답을 찾는다
  const all = guide.questions.reduce<Record<string, string>[]>((some, q) => some.flatMap((a) => q.options.map(({ value }) => ({ ...a, [q.id]: value }))), [{}]);
  const answers = all.find((a) => pickResult(guide, a) === guide.results[at])!;
  await open(`/guide/${guide.slug}`, DESKTOP);
  while ((await question().count()) > 0) {
    const id = (await question().getAttribute('data-question'))!;
    await question().locator(`[data-value="${answers[id]}"]`).press('Enter');
  }
  await page.emulateMedia({ media: 'print' });
  const printed = squeeze(await page.locator('.sources article:visible', { hasText: ID }).first().innerText());
  const reasons = getSource(ID).text.split('\n').filter((line) => /^ {2}\d+\. /.test(line)).slice(0, 9);
  expect(reasons).toHaveLength(9);
  for (const line of reasons) expect(printed).toContain(squeeze(line).replace(/<[^>]*>/g, ''));
  expect(await result().locator('.cite').first().evaluate((el) => getComputedStyle(el, '::before').display)).toBe('none');
  expect(await result().locator('.cites').first().evaluate((el) => getComputedStyle(el, '::before').content)).toContain('근거');
});

test('안내 화면은 압축하기 전에 300KB를 넘지 않는다', () => {
  const dir = path.join(site.outDir, 'guide');
  const big = fs.readdirSync(dir).map((file) => [file, Math.round(fs.statSync(path.join(dir, file)).size / 1024)] as const);
  expect(big).toHaveLength(guides.length);
  expect(big.filter(([, kb]) => kb > 300)).toEqual([]);
});

describe('직접 질문을 끄면', () => {
  let off: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    off = await serve('./src');
  }, 180_000);
  afterAll(() => off?.stop());

  test.each(SIZES)('그 자리에 공식 기관을 안내한다: %s', async (_, viewport) => {
    await open('/', viewport, true, off.url);
    expect(await page.locator('main a[href="/ask"], main textarea').count()).toBe(0);
    if (viewport === PHONE) await page.locator('.dock a').click();
    for (const tel of ['1350', '132', '1372']) expect(await page.locator(`main a[href="tel:${tel}"]:visible`).count()).toBe(1);
    expect(await seriousProblems()).toEqual([]);
    await page.goto(`${off.url}/guide/${long.slug}`);
    expect(await page.locator('main a[href="/ask"]').count()).toBe(0);
  });
});

/** 다 답한 뒤의 결과. 건너뛴 질문은 아무 보기로 채운다. */
function pickOnly(guide: Guide, answers: Record<string, string>) {
  const all = Object.fromEntries(guide.questions.map(({ id, options }) => [id, answers[id] ?? options[0]!.value]));
  return pickResult(guide, all);
}
