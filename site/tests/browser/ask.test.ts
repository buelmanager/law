import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import cases from '../../../corpus/cases.json' with { type: 'json' };
import meta from '../../../corpus/meta.json' with { type: 'json' };
import stories from '../../src/data/stories.json' with { type: 'json' };
import { getArticle } from '../../src/lib/laws.ts';
import type { AskResult, AskSource } from '../../src/scripts/ask-api.ts';
import { goHistory, launch, launchProfile, pass, serve } from './harness.ts';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const NOTICE =
  '사람이 아니라 AI가 답합니다. 질문은 답을 만들기 위해 외부 AI(Anthropic Claude)로 보내집니다. 이름과 연락처는 적지 마세요.';
const QUESTION = '퇴직금은 언제까지 받아야 하나요?';
vi.setConfig({ testTimeout: 30_000 });

const PAY = '근로자퇴직급여 보장법 제9조';
const CASE = '판례 2020다237117';
const article = (id: string, more: Partial<AskSource> = {}): AskSource => {
  const { title, text, enforce, url } = getArticle(id);
  return { id, kind: '조문', title, text, date: enforce, url, proviso: '', delegated: false, ...more };
};
const precedent = (): AskSource => {
  const { id, title, gist, date, url } = cases.find((item) => item.id === CASE)!;
  return { id, kind: '판례', title, text: gist, date, url, proviso: '', delegated: false };
};
const EMPTY = { conclusion: [], steps: [], notes: [], sources: [], options: [], disclaimer: '' };
const ANSWER = {
  ...EMPTY,
  kind: 'answer',
  conclusion: [
    {
      text: '퇴직했다면, 법은 회사가 14일 이내에 퇴직금을 지급하도록 정합니다.',
      cites: [{ source_id: PAY, quote: '그 지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다' }],
    },
  ],
  steps: [{ text: '직장 문제는 고용노동부 상담전화 1350에 물어볼 수 있습니다.', cites: [] }],
  notes: [
    {
      text: '근로자인지는 계약의 이름보다 실제로 일한 모습을 봅니다.',
      cites: [{ source_id: CASE, quote: '근로기준법상 근로자에 해당하는지는 계약의 형식보다 근로제공관계의 실질이' }],
    },
  ],
  sources: [
    article(PAY, { proviso: '다만, 특별한 사정이 있는 경우에는 당사자 간의 합의에 따라 지급기일을 연장할 수 있다.', delegated: true }),
    precedent(),
  ],
} satisfies AskResult & { disclaimer: string };
const only = (kind: AskResult['kind'], more: Partial<AskResult> = {}) => ({ ...EMPTY, kind, ...more });
const FOUND = [article(PAY), article('근로기준법 제36조')];

let browser: Browser;
let site: Awaited<ReturnType<typeof serve>>;
let context: BrowserContext;
let page: Page;
let bodies: { question: string; history: { question: string; answer: string }[]; force: boolean }[];
/** 차례로 줄 답. 다 쓰면 마지막 것을 되풀이한다. */
let replies: (object | { status: number; json: object } | 'hang' | 'abort')[];

beforeAll(async () => {
  browser = await launch();
  site = await serve('./src', { PUBLIC_ASK: 'on' });
}, 180_000);
afterAll(async () => {
  await browser?.close();
  await site?.stop();
}, 60_000);
beforeEach(() => {
  bodies = [];
  replies = [ANSWER];
});
afterEach(() => context?.close());

async function open(viewport = PHONE, { address = '/ask', base = site.url, clock = false, js = true, from = browser } = {}) {
  context = await from.newContext({ viewport, javaScriptEnabled: js });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  if (clock) await page.clock.install();
  await fake(page);
  await page.goto(base + address);
}
const fake = (page: Page) =>
  page.route('**/api/ask', async (route) => {
    bodies.push(route.request().postDataJSON());
    const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
    if (reply === 'hang') return;
    if (reply === 'abort') return route.abort();
    await route.fulfill('status' in reply ? (reply as { status: number; json: object }) : { json: reply });
  });
const box = () => page.locator('#question');
const submit = () => page.getByRole('button', { name: '질문하기' }).click();
const ask = async (question = QUESTION) => {
  await box().fill(question);
  await submit();
};
const last = () => page.locator('.turn').last();
const title = (name: string) => last().getByRole('heading', { name, exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const answered = () => title('조문에서 찾은 내용').waitFor();
const panel = () => page.getByRole('dialog');
const squeeze = (text: string) => text.replace(/\s+/g, '');
const seriousProblems = async () => {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const { violations } = await (window as any).axe.run();
    return violations
      .filter(({ impact }: any) => impact === 'serious' || impact === 'critical')
      .map(({ id, nodes }: any) => `${id}: ${nodes[0].html}`);
  });
};

test('질문 칸 옆에 AI가 답하고 외부 AI로 보낸다는 것과 적지 말 것을 알린다', async () => {
  await open();
  expect(await page.getByText(NOTICE, { exact: true }).isVisible()).toBe(true);
  expect(await box().getAttribute('aria-describedby')).toBe('question-help');
  expect(await page.getByText('이름, 주소, 차량 번호는 가리지 못합니다.').isVisible()).toBe(true);
  expect(await page.getByText('시험 중').count()).toBe(0);
});

test('질문 칸의 초점 표시는 단추까지 싼 상자에 나온다', async () => {
  await open();
  const outline = () => page.locator('.box').evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(await outline()).toBe('none');
  await box().focus();
  expect(await outline()).toBe('solid');
});

describe.each([
  ['휴대폰', PHONE],
  ['데스크톱', DESKTOP],
])('답: %s', (_, viewport) => {
  test('결론이 먼저고, 근거를 누르면 조문과 강조한 구절이 열린다', async () => {
    await open(viewport);
    await ask();
    await answered();
    const text = await last().innerText();
    const at = [QUESTION, '법은 회사가 14일', 'AI가 제공하는 일반적인', '할 일과 기한', '예외와 조건', '근거'].map((part) => text.indexOf(part));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
    expect(await last().locator('.about').innerText()).toBe(
      `AI가 제공하는 일반적인 법률 정보이며 법률 자문이 아닙니다. 변호사가 검토하지 않았습니다. 법령 기준일 ${meta.law_date}`,
    );
    expect(text).toContain('다만, 특별한 사정이 있는 경우에는');
    expect(text).toContain('자세한 기준은 대통령령 같은 다른 법령이 따로 정합니다.');

    const cite = last().getByRole('link', { name: '퇴직급여법 제9조제1항', exact: true });
    await cite.click();
    expect(await panel().getByRole('heading').innerText()).toBe('근로자퇴직급여 보장법 제9조(퇴직금의 지급 등)');
    expect(squeeze((await page.locator('dialog mark').allTextContents()).join(''))).toBe(squeeze(ANSWER.conclusion[0]!.cites[0]!.quote));
    await page.keyboard.press('Escape');
    await panel().waitFor({ state: 'hidden' });
    await expect.poll(() => cite.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(page.url()).toBe(`${site.url}/ask`);
  });

  test('판례는 요지라고 적는다', async () => {
    await open(viewport);
    await ask();
    await last().getByRole('link', { name: `${CASE} 요지` }).click();
    expect(await panel().innerText()).toContain('2022-04-14 선고, 전문이 아닌 요지');
  });

  test('가로로 넘치지 않고, 누르는 곳은 44px, 글은 16px 이상이고, 접근성 문제가 없다', async () => {
    replies = [ANSWER, only('off_topic'), only('clarify', { options: ['보증금', '환불'] }), only('limited', { sources: FOUND }), 'abort'];
    await open(viewport);
    const look = async () => ({
      ...(await page.evaluate(() => ({
        over: document.documentElement.scrollWidth - innerWidth,
        small: [...document.querySelectorAll<HTMLElement>('main a, main button, main textarea')]
          .filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 44)
          .map((el) => el.outerHTML),
        tiny: [...document.querySelectorAll<HTMLElement>('main *')]
          .filter((el) => el.checkVisibility() && el.innerText && parseFloat(getComputedStyle(el).fontSize) < 16)
          .map((el) => el.outerHTML),
      }))),
      problems: await seriousProblems(),
    });
    const fine = { over: 0, small: [], tiny: [], problems: [] };
    expect(await look()).toEqual(fine);
    for (const heading of ['조문에서 찾은 내용', '법률 질문이 아닌 것으로 보입니다', '조금 더 알려 주세요', '지금은 AI가 답하지 못합니다', '답을 받지 못했습니다']) {
      await ask();
      await title(heading).waitFor();
      expect(await look()).toEqual(fine);
    }
  });
});

describe('예외와 적용 범위', () => {
  const PROVISO = '다만, 특별한 사정이 있는 경우에는 당사자 간의 합의에 따라 지급기일을 연장할 수 있다.';
  const SCOPE = '상시 근로자 4명 이하인 사업장에는 이 규정이 적용되지 않습니다.';
  const LEAVE = '근로기준법 제60조';
  const reply = {
    ...ANSWER,
    steps: [{ text: '1년간 80퍼센트 이상 출근했다면 15일의 유급휴가를 주도록 정합니다.', cites: [{ source_id: LEAVE, quote: '80퍼센트 이상 출근한 근로자에게 15일의 유급휴가를 주어야 한다' }] }],
    sources: [article(PAY, { proviso: PROVISO }), article(LEAVE, { scope: SCOPE, proviso: '다만, 시험용 예외입니다.' }), precedent()],
  };
  const seen = (text: string) => last().getByText(text);

  test.each([320, 375, 768, 1024, 1280, 1920])('%ipx: 접지 않고 결론 바로 아래에 보인다', async (width) => {
    replies = [reply];
    await open({ width, height: 800 });
    await ask();
    await answered();
    const y = async (text: string) => (await seen(text).boundingBox())!.y;
    // 할 일에만 인용한 법이라도 적용 범위는 결론 곁에 있다
    expect([await y('법은 회사가 14일'), await y(SCOPE), await y('AI가 제공하는 일반적인')]).toEqual(
      [await y('법은 회사가 14일'), await y(SCOPE), await y('AI가 제공하는 일반적인')].sort((a, b) => a - b),
    );
    expect(await y(PROVISO)).toBeLessThan(await y('AI가 제공하는 일반적인'));
    // 할 일의 예외는 그 할 일 아래에 있다
    expect(await y('시험용 예외입니다.')).toBeGreaterThan(await y('80퍼센트 이상 출근했다면'));
    expect(await y('시험용 예외입니다.')).toBeLessThan((await title('예외와 조건').boundingBox())!.y);
    for (const text of [SCOPE, PROVISO, '시험용 예외입니다.']) {
      expect(await seen(text).count()).toBe(1);
      expect(await seen(text).isVisible()).toBe(true);
    }
    expect(await last().locator('details').count()).toBe(0);
    if (width >= 1024) {
      await last().locator('.cite').first().click(); // 조문 칸이 열려 있어도 보인다
      expect(await seen(SCOPE).isVisible()).toBe(true);
    }
  });

  test('복사, 인쇄, 오류 신고에도 함께 들어간다', async () => {
    replies = [reply];
    await open(DESKTOP);
    await ask();
    await answered();
    const copied = await last().evaluate((el) => {
      getSelection()!.selectAllChildren(el);
      return getSelection()!.toString();
    });
    await page.emulateMedia({ media: 'print' });
    for (const text of [SCOPE, PROVISO]) {
      expect(copied).toContain(text);
      expect(await seen(text).isVisible()).toBe(true);
    }
    expect(await page.locator('.dock').isVisible()).toBe(false);
    await page.emulateMedia({ media: 'screen' });
    await button('답변 오류 신고').click();
    await page.locator('.report').waitFor();
    for (const text of [SCOPE, PROVISO]) expect(await page.locator('.report').innerText()).toContain(text);
  });

  // 특례법 제3조 ②의 예외는 열두 호가 딸린 긴 글이다. 서버가 보내는 모양(backend/law/quote.py의 provisos)으로 자른다.
  const FAULT = '교통사고처리 특례법 제3조';
  const LONG = getArticle(FAULT).text.match(/^②[^]*?(다만[^]*)$/m)![1]!.trimEnd();
  const fault = {
    ...only('answer'),
    conclusion: [{ text: '차의 운전자가 업무상과실치상죄를 범했다면, 법은 피해자의 뜻에 반하여 공소를 제기할 수 없도록 정합니다.', cites: [{ source_id: FAULT, quote: '피해자의 명시적인 의사에 반하여 공소(公訴)를 제기할 수 없다' }] }],
    sources: [article(FAULT, { proviso: LONG, scope: SCOPE })],
  };

  test.each([375, 1280])('%ipx: 여러 줄인 긴 예외도 줄마다 모두 보인다', async (width) => {
    expect(LONG.split('\n').length).toBeGreaterThan(12);
    replies = [fault];
    await open({ width, height: 800 });
    await ask();
    await answered();
    const box = last().locator('.caveats');
    expect(squeeze(await box.innerText())).toContain(squeeze(LONG));
    // 상자 안에서 잘리거나 따로 굴러가지 않는다
    expect(await box.evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth])).toEqual([0, 0]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });

  // 화면을 덮는 것까지 봐야 하므로 PDF를 그림으로 바꿔 본다. poppler(pdftotext, pdftoppm)가 있어야 한다.
  test.each([
    ['휴대폰', PHONE],
    ['데스크톱', DESKTOP],
  ])('조문을 연 채 인쇄해도 답과 예외가 그대로 나온다: %s', async (_, viewport) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lawbot-print-'));
    const print = async (name: string) => {
      const file = path.join(dir, `${name}.pdf`);
      await page.pdf({ path: file, format: 'A4' });
      execFileSync('pdftoppm', ['-r', '40', '-gray', file, path.join(dir, name)]);
      const pages = fs.readdirSync(dir).filter((item) => item.startsWith(`${name}-`)).sort();
      /** 쪽마다 어두운 점의 수 */
      const dark = pages.map((item) => fs.readFileSync(path.join(dir, item)).subarray(20).filter((level) => level < 128).length);
      return { text: squeeze(execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' })), dark };
    };
    try {
      replies = [fault];
      await open(viewport);
      await ask();
      await answered();
      const closed = await print('closed');
      await last().locator('.cite').first().click();
      await panel().waitFor();
      const opened = await print('opened');

      for (const part of [QUESTION, SCOPE, 'AI가 제공하는 일반적인 법률 정보이며 법률 자문이 아닙니다.', ...LONG.split('\n')]) {
        expect(opened.text).toContain(squeeze(part));
      }
      expect(opened.text).toBe(closed.text);
      expect(opened.dark.length).toBe(closed.dark.length);
      opened.dark.forEach((dots, i) => expect(dots).toBeGreaterThan(closed.dark[i]! * 0.9));
      expect(closed.dark[0]).toBeGreaterThan(500);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  test('같은 적용 범위는 한 번만, 찾은 조문만 보일 때도 적는다', async () => {
    replies = [{ ...reply, sources: [article(PAY, { scope: SCOPE }), article(LEAVE, { scope: SCOPE })] }, only('limited', { sources: [article(LEAVE, { scope: SCOPE })] })];
    await open();
    await ask();
    await answered();
    expect(await seen(SCOPE).count()).toBe(1);
    await ask();
    await title('지금은 AI가 답하지 못합니다').waitFor();
    expect(await seen(SCOPE).isVisible()).toBe(true);
  });

  test('칸이 없거나 비어 있으면 아무것도 적지 않는다', async () => {
    const { proviso: _, ...bare } = article(PAY);
    replies = [
      { ...ANSWER, sources: [bare, precedent()] },
      { ...ANSWER, sources: [article(PAY, { scope: '', proviso: '' }), precedent()] },
    ];
    await open();
    for (const count of [1, 2]) {
      await ask();
      await expect.poll(() => page.locator('.turn .conclusion').count()).toBe(count);
      expect(await last().getByText(/적용 범위|의 예외/).count()).toBe(0);
    }
  });
});

test('데스크톱에서 조문을 여닫아도 대화가 움직이지 않는다', async () => {
  await open(DESKTOP);
  await ask();
  await answered();
  const look = () =>
    page.evaluate(() => ['.reply', '.claim .cite', '.dock'].map((selector) => document.querySelector(selector)!.getBoundingClientRect().toJSON()));
  const before = await look();
  await last().locator('.claim .cite').first().click();
  await page.waitForTimeout(300);
  expect(await look()).toEqual(before);
  await page.keyboard.press('Escape');
  await panel().waitFor({ state: 'hidden' });
  expect(await look()).toEqual(before);
});

test.each([
  ['휴대폰', PHONE],
  ['데스크톱', DESKTOP],
])('답이 오면 질문이 맨 위에 있고, 답을 읽는 동안 질문 칸이 화면 아래에 있다: %s', async (_, viewport) => {
  await open(viewport);
  expect(await button('처음부터 새로 묻기').isVisible()).toBe(false);
  await ask();
  await answered();
  await ask('이어서 묻는 말');
  await expect.poll(() => page.locator('.turn .conclusion').count()).toBe(2);
  const heading = (await last().locator('h2').boundingBox())!;
  expect(heading.y).toBeGreaterThanOrEqual(0);
  expect(heading.y).toBeLessThan(60);
  const dock = (await page.locator('.dock').boundingBox())!;
  expect(Math.round(dock.y + dock.height)).toBe(viewport.height);
  expect(dock.height).toBeLessThan(viewport.height * 0.2);
});

test('앞 대화 두 번까지 함께 보낸다', async () => {
  await open();
  for (const [i, question] of ['첫째 질문', '둘째 질문', '셋째 질문', '넷째 질문'].entries()) {
    await ask(question);
    await expect.poll(() => page.locator('.turn .conclusion').count()).toBe(i + 1);
    expect(await box().inputValue()).toBe('');
  }
  expect(bodies.map(({ history }) => history.map(({ question }) => question))).toEqual([
    [],
    ['첫째 질문'],
    ['첫째 질문', '둘째 질문'],
    ['둘째 질문', '셋째 질문'],
  ]);
  expect(bodies[1]!.history[0]!.answer).toContain('법은 회사가 14일 이내에');
});

test('보기를 누르면 앞 질문에 이어 묻는다', async () => {
  replies = [only('clarify', { options: ['월급·퇴직금', '보증금'] }), ANSWER];
  await open();
  await ask('돈을 못 받았어요');
  await button('보증금').click();
  await answered();
  expect(bodies[1]).toEqual({
    question: '보증금',
    history: [{ question: '돈을 못 받았어요', answer: '되물음: 월급·퇴직금, 보증금 가운데 무엇인가요?' }],
    force: false,
  });
  expect(await button('월급·퇴직금').count()).toBe(0);
});

test.each([
  ['off_topic', '법률 질문이 아닌 것으로 보입니다'],
  ['out_of_area', '다루지 않는 분야로 보입니다'],
] as const)('%s이면 알리고, 그래도 물어보면 force로 보낸다', async (kind, heading) => {
  replies = [only(kind), ANSWER];
  await open();
  await ask('친구가 돈을 안 갚아요');
  await title(heading).waitFor();
  expect(await box().inputValue()).toBe('친구가 돈을 안 갚아요');
  await button('그래도 물어보기').click();
  await answered();
  expect(bodies[1]).toEqual({ question: '친구가 돈을 안 갚아요', history: [], force: true });
  expect(await page.locator('.turn').count()).toBe(1);
});

test('관련 없는 질문에는 보기를 주고, 누르면 보내지 않고 칸으로 옮긴다', async () => {
  replies = [only('off_topic')];
  await open();
  await ask('오늘 저녁 뭐 먹지?');
  await button('집주인이 보증금을 안 돌려줘요').click();
  expect(await box().inputValue()).toBe('집주인이 보증금을 안 돌려줘요');
  expect(await box().evaluate((el) => el === document.activeElement)).toBe(true);
  expect(bodies.length).toBe(1);
});

test.each([
  ['limited', '지금은 AI가 답하지 못합니다'],
  ['not_found', '조문에서 답을 찾지 못했습니다'],
] as const)('%s이면 답이 아니라 찾은 조문과 안내, 전화번호를 보인다', async (kind, heading) => {
  replies = [only(kind, { sources: FOUND }), only(kind)];
  await open();
  await ask();
  await title(heading).waitFor();
  expect(await last().getByText('답이 아니라 검색으로 찾은 조문입니다.').isVisible()).toBe(true);
  expect(await last().locator('.conclusion, .claim').count()).toBe(0);
  for (const tel of ['132', '1350', '1372']) expect(await last().locator(`a[href="tel:${tel}"]`).isVisible()).toBe(true);
  expect(await last().locator('a[href^="/guide/"]').count()).toBeGreaterThan(0);
  await last().getByRole('link', { name: `${PAY}(퇴직금의 지급 등)` }).click();
  expect(await panel().innerText()).toContain('14일 이내에 퇴직금을');
  await page.goBack();
  await panel().waitFor({ state: 'hidden' });
  expect(await box().inputValue()).toBe(QUESTION);

  // 찾은 조문이 없으면 그 자리도 없다
  await submit();
  await expect.poll(() => page.locator('.turn').count()).toBe(2);
  await title(heading).waitFor();
  expect(await title('질문과 가까운 조문').count()).toBe(0);
});

describe('기다리기', () => {
  test('3초와 15초에 할 말을 바꾸고, 90초에 그만두고 다시 보내기를 준다', async () => {
    replies = ['hang', ANSWER];
    await open(PHONE, { clock: true });
    await ask();
    const status = last().locator('.reply');
    await expect.poll(() => status.innerText()).toContain('질문을 보냈습니다.');
    await page.clock.runFor(3_000);
    expect(await status.innerText()).toContain('조문을 찾고 있습니다');
    await page.clock.runFor(12_000);
    expect(await status.innerText()).toContain('쉬던 서버를 깨우고 있습니다. 1분쯤 걸릴 수 있습니다');
    await page.clock.runFor(74_000);
    expect(await button('다시 보내기').count()).toBe(0);
    await page.clock.runFor(1_000);
    await button('다시 보내기').click();
    await answered();
    expect(bodies[1]).toEqual(bodies[0]);
    expect(await page.locator('.turn').count()).toBe(1);
  });

  test('기다리는 동안 또 눌러도 한 번만 보내고, 새로 쓴 글은 지우지 않는다', async () => {
    let release = () => {};
    await open();
    await page.unroute('**/api/ask');
    await page.route('**/api/ask', async (route) => {
      bodies.push(route.request().postDataJSON());
      await new Promise<void>((resolve) => (release = resolve));
      await route.fulfill({ json: ANSWER });
    });
    await ask();
    await expect.poll(() => bodies.length).toBe(1);
    await box().fill('다음에 물을 말');
    await page.getByRole('button', { name: '질문하기' }).click({ force: true });
    release();
    await answered();
    expect(bodies.length).toBe(1);
    expect(await box().inputValue()).toBe('다음에 물을 말');
  });
});

describe('오류에도 쓴 질문이 칸에 남는다', () => {
  test.each<[string, (typeof replies)[number], string]>([
    ['끊긴 연결', 'abort', '답을 받지 못했습니다'],
    ['서버 오류', { status: 500, json: {} }, '답을 받지 못했습니다'],
    ['잇따라 보냄', { status: 429, json: { retry_after: 42 } }, '잠시 뒤에 다시 보내 주세요'],
    ['하루 횟수', { status: 429, json: { retry_after: 18_000 } }, '오늘 보낼 수 있는 질문을 다 썼습니다'],
  ])('%s', async (_, reply, heading) => {
    replies = [reply];
    await open();
    await ask();
    await title(heading).waitFor();
    expect(await box().inputValue()).toBe(QUESTION);
  });

  test.each<[string, object]>([
    ['인용이 없는 문장', { ...ANSWER, conclusion: [{ text: '글' }] }],
    ['null인 문장', { ...ANSWER, steps: [null] }],
    ['모르는 꼴의 근거', { ...ANSWER, sources: [{ ...article(PAY), id: '이상한이름' }], conclusion: [{ text: '글', cites: [{ source_id: '이상한이름', quote: '가' }] }] }],
    ['주소가 없는 근거', { ...ANSWER, sources: [{ id: PAY, kind: '조문' }] }],
  ])('모양이 깨진 답: %s', async (_, broken) => {
    replies = [broken, ANSWER];
    await open();
    await ask();
    await title('답을 받지 못했습니다').waitFor();
    expect(await box().inputValue()).toBe(QUESTION);
    await button('다시 보내기').click();
    await answered();
    expect(bodies[1]!.history).toEqual([]); // 깨진 답은 대화에 넣지 않는다
  });

  test('칸을 고친 뒤 다시 보내기를 누르면 고친 질문을 보낸다', async () => {
    replies = ['abort', ANSWER];
    await open();
    await ask();
    await title('답을 받지 못했습니다').waitFor();
    await box().fill('월급은 언제 받나요? 010-1234-5678');
    await button('다시 보내기').click();
    await answered();
    expect(bodies[1]!.question).toBe('월급은 언제 받나요? (번호 가림)');
    expect(await page.locator('.turn h2').allInnerTexts()).toEqual(['월급은 언제 받나요? (번호 가림)']);
    expect(await last().getByText('(번호 가림)으로 바꿔 보냈습니다.').isVisible()).toBe(true);
  });

  test('횟수를 넘으면 얼마나 기다릴지, 길면 갈 곳을 알린다', async () => {
    replies = [{ status: 429, json: { retry_after: 42 } }, { status: 429, json: { retry_after: 18_000 } }];
    await open();
    await ask();
    await last().getByText('42초 뒤에').waitFor();
    await submit();
    await last().getByText('약 5시간 뒤에').waitFor();
    expect(await last().locator('a[href="tel:132"]').isVisible()).toBe(true);
    expect(await last().getByRole('link', { name: '상황별 안내 보기' }).getAttribute('href')).toBe('/');
  });

  test('그래도 물어보기의 하루 횟수를 넘으면 고쳐 보내라고 한다', async () => {
    replies = [only('off_topic'), { status: 429, json: { retry_after: 80_000 } }];
    await open();
    await ask();
    await button('그래도 물어보기').click();
    await title('오늘은 ‘그래도 물어보기’를 더 쓸 수 없습니다').waitFor();
    expect(await box().inputValue()).toBe(QUESTION);
  });

  test('비었거나 너무 길면 보내지 않고 까닭을 적는다', async () => {
    await open();
    await submit();
    expect(await page.getByRole('alert').innerText()).toBe('질문을 적어 주세요.');
    await ask('가'.repeat(501));
    expect(await page.getByRole('alert').innerText()).toBe('500자까지 보낼 수 있습니다. 지금 501자입니다.');
    expect(await box().getAttribute('aria-invalid')).toBe('true');
    expect(await box().inputValue()).toBe('가'.repeat(501));
    expect(bodies).toEqual([]);
  });
});

describe('개인정보', () => {
  test('번호는 보내기 전에 가린 모양을 보여 주고 가려서 보낸다', async () => {
    await open();
    await box().fill('제 번호는 010-1234-5678이고 퇴직금을 못 받았어요');
    expect(await page.getByText('이렇게 가리고 보냅니다.').isVisible()).toBe(true);
    expect(await page.locator('#masked').innerText()).toBe('제 번호는 (번호 가림)이고 퇴직금을 못 받았어요');
    await submit();
    await answered();
    expect(JSON.stringify(bodies)).not.toContain('1234');
    expect(await page.locator('.turn h2').innerText()).toBe('제 번호는 (번호 가림)이고 퇴직금을 못 받았어요');
    expect(await last().getByText('(번호 가림)으로 바꿔 보냈습니다.').isVisible()).toBe(true);
    await ask('이어서');
    await expect.poll(() => bodies.length).toBe(2);
    expect(JSON.stringify(bodies)).not.toContain('1234');
  });

  test('질문이 주소, 저장소, 방문 기록에 들어가지 않고 새로고침하면 사라진다', async () => {
    await open();
    await ask();
    await answered();
    await box().fill('쓰던 글');
    await box().blur();
    await last().locator('.cite').first().click();
    expect(await page.evaluate(() => history.state)).toEqual({ article: true });
    await page.goBack();
    expect(await page.evaluate(() => history.state)).toBeNull();
    expect(page.url()).toBe(`${site.url}/ask`);
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie, window.name])).toEqual([0, 0, '', '']);
    await page.reload();
    expect(await page.locator('.turn').count()).toBe(0);
    expect(await box().inputValue()).toBe('');
  });

  test('브라우저를 닫아도 프로필에 질문과 번호가 남지 않는다', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lawbot-profile-'));
    const SECRETS = ['고양이가', '010-1234-5678', '010-9876-5432', '퇴직금을 지급하도록'];
    const CONTROL = '대조용글자';
    /** 프로필의 파일 가운데 text가 든 것 */
    const found = (text: string) =>
      fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name))
        .filter((file) => {
          const data = fs.readFileSync(file);
          return data.includes(text) || data.includes(Buffer.from(text, 'utf16le'));
        });
    let profile = await launchProfile(dir);
    try {
      // 이 방법이 남은 글을 정말 찾는지, 남게 만든 글로 먼저 본다
      const control = profile.pages()[0]!;
      await control.goto(`${site.url}/privacy`);
      await control.evaluate((text) => history.pushState({ text }, ''), CONTROL);

      page = await profile.newPage();
      page.setDefaultTimeout(10_000);
      await fake(page);
      await page.goto(`${site.url}/`);
      await page.setViewportSize(DESKTOP);
      await page.locator('.direct textarea').fill('고양이가 010-1234-5678');
      await button('질문하기').click();
      await page.getByText('적은 질문을 옮겨 왔습니다.').waitFor();
      await submit();
      await answered();
      await box().fill('고양이가 또 010-1234-5678');
      await box().blur();
      await page.waitForTimeout(3_000); // 브라우저는 2.5초쯤 모았다가 쓴다
      await button('답변 오류 신고').click();
      await page.locator('.report').waitFor();
      await page.locator('#message').fill('고양이가 틀렸습니다');
      await page.locator('#reply').fill('010-9876-5432');
      await page.locator('#reply').blur();
      await page.waitForTimeout(3_000);
      await profile.close();

      expect(found(CONTROL).some((file) => file.includes('Sessions'))).toBe(true);
      expect(SECRETS.flatMap((text) => found(text).map((file) => `${text}: ${path.relative(dir, file)}`))).toEqual([]);

      profile = await launchProfile(dir, ['--restore-last-session']);
      await expect.poll(() => profile.pages().map((item) => new URL(item.url()).pathname)).toContain('/contact');
      for (const item of profile.pages()) {
        await item.waitForLoadState();
        const seen = await item.evaluate(() => document.documentElement.innerText + [...document.querySelectorAll('textarea, input')].map((el) => (el as HTMLInputElement).value).join());
        for (const text of SECRETS) expect(seen).not.toContain(text);
      }
    } finally {
      await profile.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
});

test('답은 글자로만 넣는다', async () => {
  const evil = '<img src=x onerror="window.hacked=1">';
  replies = [
    {
      ...ANSWER,
      conclusion: [{ text: evil, cites: ANSWER.conclusion[0]!.cites }],
      sources: [article(PAY, { title: evil, proviso: evil }), precedent()],
    },
    only('clarify', { options: [evil] }),
  ];
  await open();
  await ask(evil);
  await answered();
  expect(await last().locator('.claim-text').first().innerText()).toBe(evil);
  await last().locator('.cite').first().click();
  await page.goBack();
  await ask();
  await title('조금 더 알려 주세요').waitFor();
  expect(await page.locator('main img, dialog img').count()).toBe(0);
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
});

test('https가 아닌 주소는 링크에 넣지 않는다', async () => {
  replies = [{ ...ANSWER, sources: [article(PAY, { url: 'javascript:window.hacked=1' }), precedent()] }];
  await open();
  await ask();
  await answered();
  await last().locator('.cite').first().click();
  const links = await page.locator('.cite, dialog a').evaluateAll((all) => all.map((el) => el.getAttribute('href')));
  expect(links.filter((href) => !href!.startsWith('https://www.law.go.kr/'))).toEqual([]);
});

test('새 답이 화면 낭독기에 전해지고, 초점은 보낸 질문에 있다', async () => {
  await open();
  await ask();
  await answered();
  expect(await last().evaluate((el) => el.closest('[aria-live]')!.getAttribute('aria-live'))).toBe('polite');
  expect(await page.evaluate(() => document.activeElement!.textContent)).toBe(QUESTION);
});

describe('다른 화면과 오가기', () => {
  test('첫 화면에서 적은 질문이 칸에 있고, 아직 보내지 않았다', async () => {
    await open(DESKTOP, { address: '/' });
    await page.locator('.direct textarea').fill(QUESTION);
    await button('질문하기').click();
    await page.getByText('적은 질문을 옮겨 왔습니다.').waitFor();
    expect(await box().inputValue()).toBe(QUESTION);
    expect(bodies).toEqual([]);
    expect(page.url()).toBe(`${site.url}/ask`);
    await submit();
    await answered();
    expect(await page.getByText('적은 질문을 옮겨 왔습니다.').isVisible()).toBe(false);
  });

  test('오류 신고는 질문과 답을 넘긴다', async () => {
    await open();
    await ask();
    await answered();
    await button('답변 오류 신고').click();
    await page.waitForURL(`${site.url}/contact`);
    const report = page.locator('.report');
    await report.waitFor();
    expect(await report.innerText()).toContain(QUESTION);
    expect(await report.innerText()).toContain(`지급하도록 정합니다. (${PAY})`);
    expect(await page.evaluate(() => [history.state, window.name])).toEqual([null, '']);
  });

  describe('브라우저가 앞뒤 화면을 보관할 때', () => {
    let keeping: Browser;
    beforeAll(async () => {
      keeping = await launch({ keepPages: true });
    });
    afterAll(() => keeping?.close());

    test('신고하고 뒤로 오면 답이 그대로 있고 이어 물을 수 있다', async () => {
      await open(PHONE, { from: keeping });
      await ask();
      await answered();
      await button('답변 오류 신고').click();
      await page.locator('.report').waitFor();
      await goHistory(page, -1, '/ask');
      expect(await title('조문에서 찾은 내용').isVisible()).toBe(true);
      await ask('이어 묻기');
      await expect.poll(() => bodies.length).toBe(2);
      expect(bodies[1]!.history[0]!.question).toBe(QUESTION);
    });

    test('새로 묻기를 누르면 앞뒤 어느 화면에도 대화가 없다', async () => {
      const LATER = '두 번째로 연 화면의 질문';
      // 첫 화면 → 직접 질문 → 문의(신고) → 직접 질문(새로 엶) → 문의(신고)
      await open(DESKTOP, { address: '/', from: keeping });
      await page.locator('.direct textarea').fill(QUESTION);
      await button('질문하기').click();
      await page.getByText('적은 질문을 옮겨 왔습니다.').waitFor();
      await submit();
      await answered();
      await button('답변 오류 신고').click();
      await page.locator('.report').waitFor();
      await page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link', { name: '직접 질문' }).click();
      await page.waitForURL('**/ask');
      await ask(LATER);
      await answered();
      await last().locator('.cite').first().click();
      await page.keyboard.press('Escape');
      await panel().waitFor({ state: 'hidden' });
      await button('답변 오류 신고').click();
      await page.locator('.report').waitFor();
      await goHistory(page, -1, '/ask');
      expect(await page.locator('.turn').count()).toBe(1);

      await Promise.all([page.waitForEvent('load'), button('처음부터 새로 묻기').click()]);
      const clean = async () => {
        const seen = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll('textarea')].map((el) => el.value).join());
        expect(seen).not.toContain('14일 이내에');
        expect(await page.locator('.turn, .report').count()).toBe(0);
        for (const text of [QUESTION, LATER]) expect(await page.evaluate(() => [...document.querySelectorAll('textarea')].map((el) => el.value).join())).not.toContain(text);
      };
      await clean();
      await goHistory(page, 1, '/contact');
      await clean();
      for (const [delta, pathname] of [[-2, '/contact'], [-1, '/ask'], [-1, '/']] as const) {
        await goHistory(page, delta, pathname);
        await clean();
      }
    });
  });

  describe('넘기지 못했을 때', () => {
    let other: http.Server;
    /** 다른 사이트. 우리 화면은 localhost다. */
    let elsewhere: string;
    beforeAll(async () => {
      other = http.createServer((_, response) => response.setHeader('content-type', 'text/html').end('<p>다른 사이트</p>'));
      await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
      elsewhere = `http://127.0.0.1:${(other.address() as { port: number }).port}/`;
    });
    afterAll(() => void other?.close());

    const FAILURES: [string, (page: Page) => Promise<unknown>][] = [
      ['404', (page) => page.route('**/contact', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<p>없음</p>' }))],
      ['끊김', (page) => page.route('**/contact', (route) => route.abort('connectionfailed'))],
      ['멈춤', (page) => page.route('**/contact', () => {})],
    ];
    /** click()은 화면이 넘어가기를 기다려, 멈춘 때는 끝나지 않는다 */
    const press = () => button('답변 오류 신고').evaluate((el) => (el as HTMLElement).click());
    const failToReport = async (fail: (page: Page) => Promise<unknown>) => {
      await open();
      await ask('고양이가 물어뜯은 벽지');
      await answered();
      await fail(page);
      await press();
      await page.waitForTimeout(500);
    };

    test.each(FAILURES)('%s: 다른 사이트가 질문과 답을 읽지 못한다', async (_, fail) => {
      await failToReport(fail);
      await page.goto(elsewhere);
      const name = await page.evaluate(() => window.name);
      expect(name).not.toMatch(/고양이|벽지|퇴직|question|report/);
      const words = Buffer.from(name.split('.').at(-1)!, 'base64').toString('utf8');
      expect(words).not.toMatch(/고양이|벽지|퇴직|question|report/);
    });

    test.each(FAILURES)('%s: 우리 사이트의 다른 화면으로 가면 이름과 열쇠가 모두 지워진다', async (_, fail) => {
      for (const address of ['/', '/guide/severance-pay-unpaid', '/privacy', '/story', '/ask', '/없는-주소']) {
        await context?.close();
        await failToReport(fail);
        await page.goto(site.url + address);
        await page.waitForTimeout(100);
        expect(await page.evaluate(() => [window.name, sessionStorage.length])).toEqual(['', 0]);
      }
    });

    test('저장소에는 열쇠만 있고 내용이 없다', async () => {
      // 204면 보던 화면에 그대로 남는다
      await failToReport((page) => page.route('**/contact', (route) => route.fulfill({ status: 204 })));
      const stored = await page.evaluate(() => Object.entries(sessionStorage));
      expect(stored.length).toBe(1);
      expect(Buffer.from(stored[0]![1], 'base64').length).toBe(32);
      expect(await page.evaluate(() => [localStorage.length, document.cookie, history.state])).toEqual([0, '', null]);
      // 넘길 때마다 새 열쇠다
      await press();
      await expect.poll(() => page.evaluate(() => Object.values(sessionStorage)[0])).not.toBe(stored[0]![1]);
    });

    test('밖에서 심은 이름은 채우지 않는다', async () => {
      await open();
      await page.goto(elsewhere);
      await page.evaluate(() => void (window.name = '{"path":"/ask","state":{"question":"가짜 질문"}}'));
      await page.goto(`${site.url}/ask`);
      await page.waitForTimeout(300);
      expect(await box().inputValue()).toBe('');
      expect(await page.getByText('적은 질문을 옮겨 왔습니다.').isVisible()).toBe(false);
      expect(await page.evaluate(() => window.name)).toBe('');
      await ask();
      await answered();
    });

    test('암호로 바꿀 수 없으면 글 없이 화면만 옮긴다', async () => {
      await open();
      await page.addInitScript(() => Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }));
      await page.reload();
      await ask();
      await answered();
      await button('답변 오류 신고').click();
      await page.waitForURL('**/contact');
      await page.waitForTimeout(300);
      expect(await page.locator('.report').count()).toBe(0);
      expect(await page.evaluate(() => [window.name, sessionStorage.length])).toEqual(['', 0]);
    });
  });

  describe('넘기는 데 시간이 걸릴 때', () => {
    /** 이 화면부터 암호로 바꾸고 푸는 일을 늦춘다 */
    const slow = (page: Page) =>
      page.addInitScript(() => {
        for (const name of ['encrypt', 'decrypt'] as const) {
          const original = SubtleCrypto.prototype[name];
          SubtleCrypto.prototype[name] = async function (...args) {
            await new Promise((resolve) => setTimeout(resolve, 600));
            return original.apply(this, args);
          };
        }
      });

    test('두 번 눌러도 한 번만 옮겨 간다', async () => {
      await open();
      await slow(page);
      await page.reload();
      await ask();
      await answered();
      const length = await page.evaluate(() => history.length);
      await button('답변 오류 신고').dblclick();
      await page.locator('.report').waitFor();
      expect(await page.evaluate(() => history.length)).toBe(length + 1);
    });

    test('기다리는 사이 다른 화면에 갔다 오면 뒤늦게 옮기지 않는다', async () => {
      const keeping = await launch({ keepPages: true });
      try {
        await open(PHONE, { from: keeping });
        await slow(page);
        await page.reload();
        await ask();
        await answered();
        await button('답변 오류 신고').click();
        await page.evaluate(() => location.assign('/privacy'));
        await page.waitForURL('**/privacy');
        await goHistory(page, -1, '/ask');
        await page.waitForTimeout(1_000);
        expect(new URL(page.url()).pathname).toBe('/ask');
        expect(await title('조문에서 찾은 내용').isVisible()).toBe(true);
        expect(await page.evaluate(() => [window.name, sessionStorage.length])).toEqual(['', 0]);
        // 그 뒤에 누르면 다시 된다
        await button('답변 오류 신고').click();
        await page.locator('.report').waitFor();
      } finally {
        await keeping.close();
      }
    });

    test('넘어온 글을 채우기 전에 쓰기 시작했으면 덮어쓰지 않는다', async () => {
      await open(PHONE, { address: '/privacy' });
      await slow(page);
      await pass(page, '/ask', { question: '넘어온 질문' });
      await page.goto(`${site.url}/ask`);
      await box().fill('내가 지금 쓴 글');
      await page.waitForTimeout(1_000);
      expect(await box().inputValue()).toBe('내가 지금 쓴 글');
      expect(await page.getByText('적은 질문을 옮겨 왔습니다.').isVisible()).toBe(false);
    });

    test('채우기 전에 이미 보냈으면 채우지 않는다', async () => {
      await open(PHONE, { address: '/privacy' });
      await slow(page);
      await pass(page, '/ask', { question: '넘어온 질문' });
      await page.goto(`${site.url}/ask`);
      await ask();
      await answered();
      await page.waitForTimeout(1_000);
      expect(await box().inputValue()).toBe('');
    });
  });

  test.each<[string, Parameters<Locator['click']>[0]]>([
    ['가운데 단추', { button: 'middle' }],
    ['새 창 자판', { modifiers: ['ControlOrMeta'] }],
  ])('사연의 묻기를 새 창으로 열면 보던 화면과 새 창에 아무것도 남기지 않는다: %s', async (_, how) => {
    await open(DESKTOP, { address: `/story/${stories.find(({ guide }) => !guide)!.slug}` });
    const [opened] = await Promise.all([context.waitForEvent('page'), page.locator('[data-ask]').click(how)]);
    await opened.waitForLoadState();
    await opened.waitForTimeout(300);
    expect(await opened.evaluate(() => [location.pathname, window.name, sessionStorage.length])).toEqual(['/ask', '', 0]);
    expect(await page.evaluate(() => [location.pathname.startsWith('/story/'), window.name, sessionStorage.length])).toEqual([true, '', 0]);
  });

  test('조문을 연 채 이어 묻고 새로 묻기를 누르면 비워진다', async () => {
    await open(DESKTOP);
    await ask('첫째');
    await answered();
    await last().locator('.cite').first().click();
    await ask('둘째');
    await expect.poll(() => page.locator('.turn .conclusion').count()).toBe(2);
    await Promise.all([page.waitForEvent('load'), button('처음부터 새로 묻기').click()]);
    await page.waitForTimeout(300);
    expect(await page.locator('.turn').count()).toBe(0);
    expect(await box().inputValue()).toBe('');
    expect(await panel().isVisible()).toBe(false);
  });
});

test('광고를 켜도 이 화면에는 광고 코드가 없고, 근거 자료를 통째로 싣지 않는다', () => {
  const html = fs.readFileSync(path.join(site.outDir, 'ask.html'), 'utf8');
  expect(html).not.toMatch(/daumcdn|kakao_ad_area/);
  expect(html.length).toBeLessThan(100_000);
  const scripts = fs.readdirSync(path.join(site.outDir, '_astro')).filter((file) => file.endsWith('.js'));
  for (const file of scripts) expect(fs.statSync(path.join(site.outDir, '_astro', file)).size).toBeLessThan(60_000);
});

test('스크립트가 없으면 쓸 수 없는 칸 대신 갈 곳을 보인다', async () => {
  await open(PHONE, { js: false });
  expect(await box().isVisible()).toBe(false);
  expect(await page.locator('main a[href="tel:132"]').isVisible()).toBe(true);
});

test('PUBLIC_ASK가 beta면 시험 중이라고 알린다', async () => {
  const beta = await serve('./src', { PUBLIC_ASK: 'beta' });
  try {
    await open(PHONE, { base: beta.url });
    expect(await page.getByText('시험 중입니다.').isVisible()).toBe(true);
    await ask();
    await answered();
    expect(await page.getByText('시험 중입니다.').count()).toBe(1);
  } finally {
    await beta.stop();
  }
}, 180_000);

test('PUBLIC_ASK를 적지 않으면 질문 칸 대신 공식 기관을 보이고, 어느 화면에도 /ask로 가는 길이 없다', async () => {
  const off = await serve('./src');
  try {
    await open(PHONE, { base: off.url });
    expect(await page.locator('textarea, form').count()).toBe(0);
    for (const tel of ['132', '1350', '1372']) expect(await page.locator(`a[href="tel:${tel}"]`).isVisible()).toBe(true);
    const pages = fs.readdirSync(off.outDir, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.html'));
    const text = (file: string) => fs.readFileSync(path.join(off.outDir, file), 'utf8');
    expect(pages.filter((file) => /href="\/ask"/.test(text(file)))).toEqual([]);
    // 메타 설명과 숨은 글까지, 없는 기능을 말하는 화면이 없다
    expect(pages.filter((file) => /직접 질문|질문하기|질문을 보내|\bAI\b|AI[가-힣]|인공지능|Claude|Hugging Face/.test(text(file)))).toEqual([]);
    // 첫 화면의 휴대폰 아래 단추는 같은 화면의 기관 목록으로 간다
    const home = text('index.html');
    for (const [, id] of home.matchAll(/href="#([^"]+)"/g)) expect(home).toContain(`id="${id}"`);
  } finally {
    await off.stop();
  }
}, 180_000);
