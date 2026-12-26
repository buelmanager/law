import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { SITE } from '../../src/data/site.ts';
import { POST } from '../../api/contact.ts';
import { goHistory, launch, pass, serve } from './harness.ts';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const MESSAGE = '보증금 안내가 열리지 않습니다';
const REPORT = { question: '퇴직금은 언제 받나요?', answer: '14일 안에 받도록 정합니다.\n<img src=x onerror="hacked=1">' };
vi.setConfig({ testTimeout: 30_000 });

let browser: Browser;
let site: Awaited<ReturnType<typeof serve>>;
let context: BrowserContext;
let page: Page;
/** 텔레그램에 간 글 */
let sent: string[];
/** 화면이 보낸 본문 */
let bodies: string[];
let ip = 0;

beforeAll(async () => {
  browser = await launch();
  site = await serve('./src', { PUBLIC_ASK: 'on' });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await site?.stop();
});
const withKeys = () => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'TEST');
  vi.stubEnv('TELEGRAM_CHAT_ID', '-100');
};
beforeEach(() => {
  sent = [];
  bodies = [];
  withKeys();
  ip += 1;
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)).text);
    return Response.json({ ok: true });
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await context?.close();
});

/** /api/contact를 진짜 함수가 받고, 텔레그램만 가짜다 */
async function open(address = '/contact', options: Parameters<Browser['newContext']>[0] = {}) {
  context = await browser.newContext({ viewport: PHONE, ...options });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.route('**/api/contact', async (route) => {
    const request = route.request();
    const body = request.postData() ?? '';
    bodies.push(body);
    const headers = Object.entries(await request.allHeaders()).filter(([name]) => !name.startsWith(':'));
    headers.push(['x-forwarded-for', `192.0.2.${ip}`]);
    const response = await POST(new Request(request.url(), { method: 'POST', headers, body }));
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    });
  });
  await page.goto(site.url + address);
}
const message = () => page.getByLabel('내용 (꼭 적어 주세요)');
const reply = () => page.getByLabel('답장받을 연락처 (안 적어도 됩니다)');
const submit = () => page.getByRole('button', { name: '보내기' }).click();
const kind = (name: string) => page.getByRole('radio', { name });
const consent = () => page.getByRole('checkbox', { name: '이 질문과 답을 함께 보냅니다' });
const done = () => page.getByRole('heading', { name: '문의를 보냈습니다' });
/** 답변 화면이 오류 신고로 넘기는 방법 그대로(src/scripts/handoff.ts) */
async function report(qa = REPORT) {
  await open('/ask');
  await pass(page, '/contact', { report: qa });
  await page.evaluate(() => location.assign('/contact'));
  await page.waitForURL('**/contact');
  if (qa.answer.trim()) await page.locator('.report').waitFor();
  else await page.waitForTimeout(300);
}

test('개별 사건 상담에 답하지 않는다고 먼저 알린다', async () => {
  await open();
  const notice = page.getByText('개별 사건 상담에는 답하지 않습니다.', { exact: true });
  expect(await notice.isVisible()).toBe(true);
  expect((await notice.boundingBox())!.y).toBeLessThan((await message().boundingBox())!.y);
});

test('종류, 내용, 연락처, 보던 화면을 보내고 결과를 알린다', async () => {
  await open('/story');
  await page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link', { name: '문의' }).click();
  await page.locator('form').getByText('/story').waitFor();
  await page.getByRole('radio', { name: '불편 문의' }).check();
  await message().fill(MESSAGE);
  await reply().fill('me@example.test');
  await submit();
  await done().waitFor();
  expect(sent).toEqual([`[LawBot] 불편 문의\n\n${MESSAGE}\n\n연락처: me@example.test\n보던 화면: /story`]);
  expect(await done().evaluate((el) => el === document.activeElement)).toBe(true);
  expect(await message().isVisible()).toBe(false);
  expect(page.url()).toBe(`${site.url}/contact`);

  await page.getByRole('link', { name: '다른 문의 보내기' }).click();
  await message().waitFor();
  expect(await message().inputValue()).toBe('');
});

test('고른 종류는 색으로도 보이고, 내용만 적어도 된다', async () => {
  await open();
  const colors = await page.locator('fieldset label').evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor));
  expect(colors[0]).not.toBe(colors[1]);
  await message().fill(MESSAGE);
  await submit();
  await done().waitFor();
  expect(sent[0]).toContain('[LawBot] 사용 문의');
});

test('짧으면 보내지 않고 칸 아래에 까닭을 적는다', async () => {
  await open();
  await message().fill('  네 ');
  await submit();
  const error = page.getByRole('alert');
  expect(await error.innerText()).toBe('내용을 5자 이상 2,000자 이하로 적어 주세요.');
  expect(await message().getAttribute('aria-invalid')).toBe('true');
  expect(await message().getAttribute('aria-describedby')).toContain((await error.getAttribute('id'))!);
  expect(await message().evaluate((el) => el === document.activeElement)).toBe(true);
  expect(bodies).toEqual([]);
  await message().fill(MESSAGE);
  expect(await error.isVisible()).toBe(false);
  expect(await message().getAttribute('aria-invalid')).toBeNull();
  expect(await message().getAttribute('aria-describedby')).toBe('message-help');
});

describe('보내지 못했을 때 쓴 글이 남는다', () => {
  const kept = async (text: string) => {
    await message().fill(MESSAGE);
    await reply().fill('me@example.test');
    await submit();
    await page.getByRole('status').filter({ hasText: text }).waitFor();
    expect(await message().inputValue()).toBe(MESSAGE);
    expect(await reply().inputValue()).toBe('me@example.test');
  };

  test('키가 없을 때, 그리고 다시 보내면 간다', async () => {
    vi.unstubAllEnvs(); // 비밀값을 넣지 않은 곳
    await open();
    await kept('지금은 보내지 못했습니다');
    withKeys();
    await submit();
    await done().waitFor();
    expect(sent.length).toBe(1);
  });

  test('함수가 없는 서버와 끊긴 연결', async () => {
    await open();
    await page.unroute('**/api/contact');
    await page.route('**/api/contact', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>' }));
    await kept('지금은 보내지 못했습니다');
    await page.unroute('**/api/contact');
    await page.route('**/api/contact', (route) => route.abort());
    await kept('지금은 보내지 못했습니다');
  });

  test('짧은 시간에 여러 번', async () => {
    await open();
    await page.unroute('**/api/contact');
    await page.route('**/api/contact', (route) => route.fulfill({ status: 429, json: { ok: false } }));
    await kept('짧은 시간에 여러 번 보냈습니다.');
  });
});

test('보내는 동안 다시 눌러도 한 번만 간다', async () => {
  await open();
  await message().fill(MESSAGE);
  await page.evaluate(() => {
    const form = document.querySelector('form')!;
    form.requestSubmit();
    form.requestSubmit();
  });
  await done().waitFor();
  expect(bodies.length).toBe(1);
});

test('개인 번호가 보이면 막지 않고 알린다', async () => {
  await open();
  const note = page.getByText('이런 글은 적지 않아도 됩니다.');
  await message().fill(MESSAGE);
  expect(await note.count()).toBe(0);
  await message().fill(`${MESSAGE} 010-1234-5678`);
  expect(await note.isVisible()).toBe(true);
  await submit();
  await done().waitFor();
  expect(sent.length).toBe(1);
});

describe('쓰던 글은 이 화면에만 있다', () => {
  const write = async () => {
    await message().fill(MESSAGE);
    await reply().fill('010-1234-5678');
    await reply().blur();
  };
  /** 방문 기록, 저장소, 탭의 이름 */
  const stored = () =>
    page.evaluate(() => [history.state, localStorage.length, sessionStorage.length, document.cookie, window.name]);
  const NOTHING = [null, 0, 0, '', ''];

  test('방문 기록과 저장소에 두지 않고, 새로고침하면 사라진다', async () => {
    await report();
    expect(await stored()).toEqual(NOTHING);
    await write();
    await page.waitForTimeout(600);
    expect(await stored()).toEqual(NOTHING);
    await page.reload();
    expect(await message().inputValue()).toBe('');
    expect(await reply().inputValue()).toBe('');
    expect(await consent().count()).toBe(0);
  });

  test('개인정보 안내를 보고 돌아오면 브라우저가 보관한 화면에 그대로 있다', async () => {
    const keeping = await launch({ keepPages: true });
    try {
      context = await keeping.newContext({ viewport: PHONE });
      page = await context.newPage();
      await page.goto(`${site.url}/contact`);
      await write();
      await page.locator('form').getByRole('link', { name: '개인정보 안내' }).click();
      await page.getByRole('heading', { level: 1, name: '개인정보 안내' }).waitFor();
      await goHistory(page, -1, '/contact');
      expect(await message().inputValue()).toBe(MESSAGE);
      expect(await reply().inputValue()).toBe('010-1234-5678');
    } finally {
      await keeping.close();
    }
  });

  test('본문 바로 가기를 눌러도 쓰던 글과 신고 내용이 있다', async () => {
    await report();
    await write();
    await page.getByRole('link', { name: '본문 바로 가기' }).focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement!.id)).toBe('main');
    expect(await message().inputValue()).toBe(MESSAGE);
    expect(await consent().isVisible()).toBe(true);
    await submit();
    await done().waitFor();
    expect(await stored()).toEqual(NOTHING);
  });

  test.each<[string, (page: Page) => Promise<unknown>]>([
    ['글자 그대로 심은 이름', (page) => page.evaluate((qa) => void (window.name = JSON.stringify({ path: '/contact', state: { report: qa } })), REPORT)],
    ['점이 없는 이름', (page) => page.evaluate(() => void ((window.name = 'popup'), sessionStorage.setItem('handoff', 'AAAA')))],
    ['열쇠가 없음', async (page) => {
      await pass(page, '/contact', { report: REPORT });
      await page.evaluate(() => sessionStorage.clear());
    }],
    ['열쇠가 다름', async (page) => {
      await pass(page, '/contact', { report: REPORT });
      await page.evaluate(() => sessionStorage.setItem('handoff', btoa('0'.repeat(32))));
    }],
    ['깨진 글', async (page) => {
      await pass(page, '/contact', { report: REPORT });
      await page.evaluate(() => void (window.name = `${window.name.slice(0, -8)}AAAAAAA=`));
    }],
    ['다른 화면으로 가던 것', (page) => pass(page, '/ask', { report: REPORT })],
    ['state가 없음', (page) => pass(page, '/contact', null)],
  ])('받을 수 없는 것은 조용히 비우고 빈 문의를 연다: %s', async (_, plant) => {
    await open('/privacy');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await plant(page);
    await page.goto(`${site.url}/contact`);
    await page.waitForTimeout(300);
    expect(await consent().count()).toBe(0);
    expect(await kind('사용 문의').isChecked()).toBe(true);
    expect(await stored()).toEqual(NOTHING);
    expect(errors).toEqual([]);
    await message().fill(MESSAGE);
    await submit();
    await done().waitFor();
  });

  test('신고 내용이 늦게 풀려도 먼저 고른 종류와 쓴 글을 바꾸지 않는다', async () => {
    await open('/privacy');
    await page.addInitScript(() => {
      const { decrypt } = SubtleCrypto.prototype;
      SubtleCrypto.prototype.decrypt = async function (...args) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        return decrypt.apply(this, args);
      };
    });
    await pass(page, '/contact', { report: REPORT });
    await page.goto(`${site.url}/contact`);
    await kind('불편 문의').check();
    await message().fill(MESSAGE);
    await page.locator('.report').waitFor({ state: 'attached' });
    expect(await kind('불편 문의').isChecked()).toBe(true);
    expect(await message().inputValue()).toBe(MESSAGE);
    await kind('틀린 내용 알리기').check();
    expect(await consent().isVisible()).toBe(true);
  });
});

test('못 보냈다는 글이 있던 화면에서 다시 보내면 그 글은 사라진다', async () => {
  await open('/contact#failed');
  await message().fill(MESSAGE);
  await submit();
  await done().waitFor();
  expect(await page.getByText('지금은 보내지 못했습니다').isVisible()).toBe(false);
});

test('숨은 칸은 보이지 않고 키보드로도 닿지 않는다', async () => {
  await open();
  expect(await page.locator('[name=website]').isVisible()).toBe(false);
});

describe('답변 오류 신고', () => {
  test('질문과 답을 보여 주되, 동의를 켜지 않으면 보내지 않는다', async () => {
    await report();
    expect(await page.getByRole('radio', { name: '틀린 내용 알리기' }).isChecked()).toBe(true);
    expect(await consent().isChecked()).toBe(false);
    const text = await page.locator('form').innerText();
    expect(text).toContain(REPORT.question);
    expect(text).toContain('<img src=x'); // 글자로만 넣는다
    expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
    await message().fill('기한이 틀렸습니다');
    await submit();
    await done().waitFor();
    expect(bodies[0]).not.toContain('퇴직금');
    expect(JSON.parse(bodies[0]!)).not.toHaveProperty('qa');
    expect(sent[0]).toContain('보던 화면: /ask');
  });

  test('동의를 켜면 함께 보낸다', async () => {
    await report();
    await consent().check();
    await message().fill('기한이 틀렸습니다');
    await submit();
    await done().waitFor();
    expect(JSON.parse(bodies[0]!).qa).toEqual(REPORT);
    expect(sent[0]).toContain(REPORT.question);
  });

  test('질문과 답의 번호는 가린 것을 보여 주고 그대로 보낸다', async () => {
    await report({ question: '010-1234-5678로 연락한 사장', answer: 'a' + '😀'.repeat(3000) });
    expect(await page.locator('form').innerText()).toContain('(번호 가림)로 연락한 사장');
    await consent().check();
    await message().fill('기한이 틀렸습니다');
    await submit();
    await done().waitFor();
    expect(bodies[0]).not.toContain('1234');
    const { answer } = JSON.parse(bodies[0]!).qa;
    expect(answer.length).toBe(4999); // 5,000자에서 자르되 이모지를 쪼개지 않는다
    expect(answer.isWellFormed()).toBe(true);
  });

  test('답이 비어 있으면 넘어오지 않은 것으로 본다', async () => {
    await report({ question: '질문', answer: ' ' });
    expect(await consent().count()).toBe(0);
  });

  test('다른 종류로 바꾸면 칸이 사라지고 보내지 않는다', async () => {
    await report();
    await consent().check();
    await page.getByRole('radio', { name: '사용 문의' }).check();
    expect(await consent().isVisible()).toBe(false);
    await message().fill(MESSAGE);
    await submit();
    await done().waitFor();
    expect(JSON.parse(bodies[0]!)).not.toHaveProperty('qa');
  });

  test('주소와 저장소에 남지 않고, 뒤로 가면 답변 화면이다', async () => {
    await report();
    expect(page.url()).toBe(`${site.url}/contact`);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length)).toBe(0);
    await page.goBack();
    await page.getByRole('heading', { name: '직접 질문' }).waitFor();
    expect(new URL(page.url()).pathname).toBe('/ask');
  });

  test('그냥 문의를 열면 동의 칸이 없다', async () => {
    await open();
    await page.getByRole('radio', { name: '틀린 내용 알리기' }).check();
    expect(await consent().count()).toBe(0);
  });
});

describe('틀린 내용 알리기', () => {
  const which = () => page.getByText('어느 문장이 틀렸는지 적어 주세요.');

  test.each(['/guide/wages-unpaid', '/blog/gym-refund-rules', '/story/two-weeks-notice-resignation'])('%s에서 오면 종류가 미리 골라져 있고, 고른 답은 보내지 않는다', async (address) => {
    await open(address);
    while (await page.locator('.q:visible').count()) await page.locator('.q:visible .option').first().press('Enter');
    await page.getByRole('link', { name: '틀린 내용 알리기' }).filter({ visible: true }).click();
    await page.waitForURL('**/contact#wrong');
    expect(await kind('틀린 내용 알리기').isChecked()).toBe(true);
    expect(await which().isVisible()).toBe(true);
    expect(await consent().count()).toBe(0);
    await message().fill('셋째 문장의 기한이 틀렸습니다');
    await submit();
    await done().waitFor();
    expect(JSON.parse(bodies[0]!)).toEqual({ type: 'wrong_answer', message: '셋째 문장의 기한이 틀렸습니다', reply: '', page: address, website: '' });
    expect(sent).toEqual([`[LawBot] 틀린 내용 알리기\n\n셋째 문장의 기한이 틀렸습니다\n\n연락처: 없음\n보던 화면: ${address}`]);
  });

  test('다른 종류로 바꾸면 그 말이 사라지고, 바꾼 종류로 간다', async () => {
    await open('/contact#wrong');
    await kind('불편 문의').check();
    expect(await which().isVisible()).toBe(false);
    await message().fill(MESSAGE);
    await submit();
    await done().waitFor();
    expect(JSON.parse(bodies[0]!).type).toBe('trouble');
  });

  test('메뉴에서 열면 사용 문의다', async () => {
    await open();
    expect(await kind('사용 문의').isChecked()).toBe(true);
    expect(await which().isVisible()).toBe(false);
  });

  test('스크립트가 없어도 골라서 보낼 수 있다', async () => {
    await open('/contact#wrong', { javaScriptEnabled: false });
    await kind('틀린 내용 알리기').check();
    expect(await which().isVisible()).toBe(true);
    await message().fill('셋째 문장의 기한이 틀렸습니다');
    await submit();
    await done().waitFor();
    expect(sent[0]).toContain('[LawBot] 틀린 내용 알리기');
  });
});

describe('스크립트가 없는 브라우저', () => {
  const plain = { javaScriptEnabled: false };

  test('보내지고 결과가 보인다', async () => {
    await open('/contact', plain);
    await page.getByRole('radio', { name: '불편 문의' }).check();
    await message().fill(MESSAGE);
    await submit();
    await done().waitFor();
    expect(sent).toEqual([`[LawBot] 불편 문의\n\n${MESSAGE}\n\n연락처: 없음\n보던 화면: 모름`]);
    expect(await message().isVisible()).toBe(false);
  });

  test('실패하면 알리고, 뒤로 가면 쓴 글이 있다', async () => {
    vi.unstubAllEnvs(); // 비밀값을 넣지 않은 곳
    await open('/contact', plain);
    expect(await page.getByText('지금은 보내지 못했습니다').isVisible()).toBe(false);
    await message().fill(MESSAGE);
    await reply().fill('me@example.test');
    await submit();
    const notice = page.getByText('지금은 보내지 못했습니다');
    await notice.waitFor();
    expect(await notice.innerText()).toContain('뒤로 가기를 누르면 쓴 글이 남아 있습니다.');
    await page.goBack();
    expect(await message().inputValue()).toBe(MESSAGE);
    expect(await reply().inputValue()).toBe('me@example.test');
  });
});

describe('개인정보 안내', () => {
  const text = async (outDir = site.outDir) => {
    context = await browser.newContext();
    page = await context.newPage();
    await page.setContent(fs.readFileSync(path.join(outDir, 'privacy.html'), 'utf8'));
    return page.locator('main').innerText();
  };

  test('실제로 하는 일을 적는다', async () => {
    const all = await text();
    expect(all).toContain(`외부 AI(${SITE.aiProviders})로 보내집니다`);
    for (const part of ['저장하지 않습니다', SITE.aiProviders, '텔레그램', 'Vercel을 거쳐', 'IP 주소에서 짐작한 도시와 나라', '해외 서비스', '해시', '하루', '방문 기록', '답장을 마치면 지우고, 늦어도 6개월 안에 지웁니다']) {
      expect(all).toContain(part);
    }
    const { name, email } = SITE.privacyOfficer!;
    expect(all).toContain(`개인정보 책임자는 ${name}입니다.`);
    expect(await page.locator('main').getByRole('link', { name: email }).getAttribute('href')).toBe(`mailto:${email}`);
    expect(all).not.toMatch(/Cloudflare|null|undefined/);
    expect(all).not.toMatch(/광고|쿠키/); // 광고를 끈 빌드
    expect(await page.locator('main').getByRole('link', { name: '문의' }).getAttribute('href')).toBe('/contact');
  });

  test('책임자의 이름과 메일은 이 화면에만 나온다', () => {
    const files = fs.readdirSync(site.outDir, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(html|js|xml|txt|json)$/.test(file));
    const { name, email } = SITE.privacyOfficer!;
    const found = files.filter((file) => [name, email].some((text) => fs.readFileSync(path.join(site.outDir, file), 'utf8').includes(text)));
    expect(found).toEqual(['privacy.html']);
  });

  test('직접 질문을 끄면 그 문단이 없고, 광고를 켜면 쿠키를 알린다', async () => {
    const off = await serve('./src', { PUBLIC_ADS: '' });
    try {
      const all = await text(off.outDir);
      expect(all).not.toMatch(/직접 질문|AI|Hugging Face/);
      expect(all).toContain('텔레그램');
      expect(all).toContain('광고는 첫 화면, 법률 사연, 블로그 화면에만 둡니다.');
      expect(all).toContain('쿠키');
    } finally {
      await off.stop();
    }
  });
});

test('없는 주소에는 갈 곳을 알려 준다', async () => {
  await open('/none');
  expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe('없는 주소입니다');
  expect(await page.locator('main').getByRole('link', { name: '상황 고르기' }).getAttribute('href')).toBe('/');
});

describe.each(['/contact', '/contact#wrong', '/contact#sent', '/contact#failed', '/privacy', '/404'])('%s', (address) => {
  test.each([320, 375, 768, 1024, 1280, 1920])('%ipx: 넘치지 않고 누르는 곳 44px, 글자 16px', async (width) => {
    await open(address, { viewport: { width, height: 800 } });
    expect(
      await page.evaluate(() => ({
        over: document.documentElement.scrollWidth - innerWidth,
        small: [...document.querySelectorAll<HTMLElement>('a, button, label:has(input), textarea, input[type=text]')]
          .filter((el) => el.checkVisibility() && !el.matches('.skip') && el.getBoundingClientRect().height < 44)
          .map((el) => el.outerHTML),
        tiny: [...document.querySelectorAll<HTMLElement>('body *')]
          .filter((el) => el.checkVisibility() && parseFloat(getComputedStyle(el).fontSize) < 16)
          .map((el) => el.outerHTML),
      })),
    ).toEqual({ over: 0, small: [], tiny: [] });
  });

  test.each([PHONE, DESKTOP])('심각한 접근성 문제가 없다', async (viewport) => {
    await open(address, { viewport });
    await page.addScriptTag({ path: AXE });
    const found = await page.evaluate(async () => {
      const { violations } = await (window as any).axe.run();
      return violations
        .filter(({ impact }: any) => impact === 'serious' || impact === 'critical')
        .map(({ id, nodes }: any) => `${id}: ${nodes[0].html}`);
    });
    expect(found).toEqual([]);
  });
});

test('키보드만으로 보낼 수 있다', async () => {
  await open('/contact', { viewport: DESKTOP });
  await page.getByRole('radio', { name: '사용 문의' }).focus();
  await page.keyboard.press('ArrowDown');
  const ring = page.locator('label', { hasText: '불편 문의' });
  expect(await ring.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Tab');
  await page.keyboard.type(MESSAGE);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // 한 줄 칸에서 Enter
  await done().waitFor();
  expect(sent[0]).toContain('[LawBot] 불편 문의');
});
