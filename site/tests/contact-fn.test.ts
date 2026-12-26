import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { POST } from '../api/contact.ts';

const SITE = 'https://site.test';
const TOKEN = '123456:TEST-not-a-real-token';
const SECRET_WORDS = '사장이 월급을 주지 않습니다';

const telegram = vi.fn<typeof fetch>();
const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name));
let ip = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T04:30:00Z') });
  vi.stubGlobal('fetch', telegram);
  telegram.mockReset().mockImplementation(async () => Response.json({ ok: true, result: {} }));
  consoles.forEach((spy) => spy.mockReset());
  ip += 1;
});
afterEach(() => {
  for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface Change {
  headers?: Record<string, string | null>;
  env?: { TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string };
}

/** 보내고 응답을 돌려준다. 어떤 응답에도 키와 쓴 글이 없어야 한다. body가 문자열이면 그대로 보낸다. */
async function post(body: unknown = { type: 'usage', message: SECRET_WORDS }, { headers = {}, env = {} }: Change = {}) {
  const all = { origin: SITE, 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${ip}`, ...headers };
  for (const [name, value] of Object.entries({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-100', ...env })) vi.stubEnv(name, value);
  const response = await POST(
    new Request(`${SITE}/api/contact`, {
      method: 'POST',
      headers: Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== null),
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  const everything = `${text} ${JSON.stringify([...response.headers])}`;
  expect(everything).not.toContain(TOKEN);
  expect(everything).not.toContain('월급');
  return { status: response.status, body: text && JSON.parse(text), location: response.headers.get('location') };
}

const sent = () => telegram.mock.calls.map(([, init]) => JSON.parse(String(init!.body)));
const ok = { status: 200, body: { ok: true }, location: null };
const fail = (status: number) => ({ status, body: { ok: false }, location: null });

describe('보내기', () => {
  test('텔레그램에 글자로만 한 번 보낸다', async () => {
    const message = '  <b>굵게</b> *별* [주소](https://a.test)\r\n둘째 줄 ';
    expect(await post({ type: 'usage', message, reply: ' a@b.test ', page: '/guide/severance', website: '' })).toEqual(ok);
    expect(telegram).toHaveBeenCalledTimes(1);
    expect(telegram.mock.calls[0]![0]).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    // parse_mode가 없어야 <b>나 *를 꾸밈으로 읽지 않는다
    expect(sent()).toEqual([
      {
        chat_id: '-100',
        text: `[LawBot] 사용 문의

<b>굵게</b> *별* [주소](https://a.test)
둘째 줄

연락처: a@b.test
보던 화면: /guide/severance`,
        link_preview_options: { is_disabled: true },
      },
    ]);
  });

  test.each([
    ['usage', '사용 문의'],
    ['trouble', '불편 문의'],
    ['wrong_answer', '틀린 내용 알리기'],
  ])('%s의 이름은 %s', async (type, label) => {
    expect(await post({ type, message: SECRET_WORDS })).toEqual(ok);
    expect(sent()[0].text.split('\n')[0]).toBe(`[LawBot] ${label}`);
  });

  test('연락처와 화면은 없어도 된다', async () => {
    expect(await post({ type: 'usage', message: SECRET_WORDS, reply: '  ' })).toEqual(ok);
    expect(sent()[0].text).toBe(`[LawBot] 사용 문의\n\n${SECRET_WORDS}\n\n연락처: 없음\n보던 화면: 모름`);
  });

  test('연락처의 줄바꿈으로 다른 줄을 꾸미지 못한다', async () => {
    expect(await post({ type: 'usage', message: SECRET_WORDS, reply: 'a\n보던 화면: /x\u2028b' })).toEqual(ok);
    expect(sent()[0].text).toMatch(/\n연락처: a 보던 화면: \/x b\n보던 화면: 모름$/);
  });

  test('5자와 2000자, 연락처 100자를 받는다', async () => {
    expect(await post({ type: 'usage', message: '가'.repeat(5) })).toEqual(ok);
    expect(await post({ type: 'usage', message: ` ${'가'.repeat(2000)} `, reply: 'a'.repeat(100) })).toEqual(ok);
  });

  test.each(['//evil.test', 'https://evil.test/', '/ask?q=월급', '/ask#월급', '/ask\n[LawBot]', `/${'a'.repeat(100)}`, 'ask', 7, null])(
    '경로가 아닌 화면 주소는 보내지 않는다: %j',
    async (page) => {
      expect(await post({ type: 'usage', message: SECRET_WORDS, page })).toEqual(ok);
      expect(sent()[0].text).toMatch(/보던 화면: 모름$/);
    },
  );
});

describe('질문과 답', () => {
  const qa = { question: '퇴직금은 언제 받나요?', answer: '14일 안에 받습니다.' };

  test('답변 오류 신고에는 함께 보낸다', async () => {
    expect(await post({ type: 'wrong_answer', message: SECRET_WORDS, qa })).toEqual(ok);
    expect(sent()[0].text).toMatch(/\n\n질문:\n퇴직금은 언제 받나요\?\n\n답:\n14일 안에 받습니다\.$/);
  });

  test('다른 문의에 딸려 온 것은 버린다', async () => {
    expect(await post({ type: 'usage', message: SECRET_WORDS, qa })).toEqual(ok);
    expect(sent()[0].text).not.toContain('퇴직금');
  });

  test('4,096자를 넘으면 차례로 나눠 보내고 글자를 잃지 않는다', async () => {
    const message = '😀'.repeat(1000);
    const answer = '나\n'.repeat(2499) + '끝';
    expect(await post({ type: 'wrong_answer', message, qa: { question: '다'.repeat(500), answer } })).toEqual(ok);
    const texts: string[] = sent().map(({ text }) => text);
    expect(texts.length).toBe(2);
    for (const text of texts) {
      expect(text.length).toBeLessThanOrEqual(4096);
      expect(text.isWellFormed()).toBe(true);
    }
    const squeeze = (text: string) => text.replace(/\s/g, '');
    expect(texts.map((text) => text.split('\n')[0])).toEqual(['(1/2)', '(2/2)']);
    const all = squeeze(texts.map((text) => text.replace(/^\(\d\/\d\)\n/, '')).join(''));
    expect(all).toContain(squeeze(message));
    expect(all).toMatch(new RegExp(`답:${squeeze(answer)}$`));
  });

  test('이모지 가운데를 자르지 않는다', async () => {
    const answer = 'a' + '😀'.repeat(2400);
    await post({ type: 'wrong_answer', message: SECRET_WORDS, qa: { question: '가', answer } });
    await post({ type: 'wrong_answer', message: `${SECRET_WORDS}.`, qa: { question: '가', answer } });
    const texts: string[] = sent().map(({ text }) => text);
    expect(texts.length).toBe(4);
    for (const text of texts) expect(text.isWellFormed()).toBe(true);
  });

  test('가장 길어도 세 번이다', async () => {
    const qa = { question: '다'.repeat(500), answer: '나'.repeat(5000) };
    expect(await post({ type: 'wrong_answer', message: '가'.repeat(2000), reply: 'a'.repeat(100), qa })).toEqual(ok);
    expect(sent().map(({ text }) => text.slice(0, 6))).toEqual(['(1/3)\n', '(2/3)\n', '(3/3)\n']);
    for (const { text } of sent()) expect(text.length).toBeLessThanOrEqual(4096);
  });

  test('질문과 답의 개인 번호는 가리고, 내용은 쓴 그대로 보낸다', async () => {
    const qa = { question: '010-1234-5678로 연락한 사장', answer: 'a@b.co로 물으세요' };
    expect(await post({ type: 'wrong_answer', message: '제 번호는 010-9999-8888', qa })).toEqual(ok);
    expect(sent()[0].text).toContain('제 번호는 010-9999-8888');
    expect(sent()[0].text).toContain('질문:\n(번호 가림)로 연락한 사장\n\n답:\n(번호 가림)로 물으세요');
  });

  test('나눠 보내다 하나라도 실패하면 보냈다고 하지 않는다', async () => {
    telegram.mockImplementationOnce(async () => Response.json({ ok: true }));
    telegram.mockImplementationOnce(async () => Response.json({ ok: false }, { status: 500 }));
    const long = { question: '가', answer: '나'.repeat(5000) };
    expect(await post({ type: 'wrong_answer', message: SECRET_WORDS, qa: long })).toEqual(fail(502));
  });
});

describe('보내지 않기', () => {
  afterEach(() => expect(telegram).not.toHaveBeenCalled());

  test.each(['https://spam.test', ' '])('숨은 칸이 차면 보낸 척만 한다: %j', async (website) => {
    expect(await post({ type: 'usage', message: SECRET_WORDS, website })).toEqual(ok);
  });

  test.each([
    ['다른 사이트', 'https://evil.test'],
    ['다른 프로토콜', 'http://site.test'],
    ['null', 'null'],
    ['없음', null],
  ])('다른 출처는 403: %s', async (_, origin) => {
    expect(await post(undefined, { headers: { origin } })).toEqual(fail(403));
  });

  test('스크립트 없는 폼이 403이면 읽을 수 있는 글로 알린다', async () => {
    const response = await POST(
      new Request(`${SITE}/api/contact`, {
        method: 'POST',
        headers: { origin: 'null', 'content-type': 'application/x-www-form-urlencoded' },
        body: 'type=usage&message=12345',
      }),
    );
    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toContain('지금은 보내지 못했습니다');
  });

  const good = { type: 'usage', message: SECRET_WORDS };
  test.each([
    ['종류 없음', { message: SECRET_WORDS }],
    ['모르는 종류', { ...good, type: 'constructor' }],
    ['글 없음', { type: 'usage' }],
    ['4자', { ...good, message: '  가나다라\n' }],
    ['보이지 않는 글자 5개', { ...good, message: '\u200b'.repeat(5) }],
    ['한글 채움 문자 5개', { ...good, message: '\u3164'.repeat(5) }],
    ['제어 문자 5개', { ...good, message: '\u0000\u0001\u0002\u0003\u0004' }],
    ['2001자', { ...good, message: '가'.repeat(2001) }],
    ['글이 글자가 아님', { ...good, message: ['가', '나', '다', '라', '마'] }],
    ['연락처 101자', { ...good, reply: 'a'.repeat(101) }],
    ['연락처가 글자가 아님', { ...good, reply: 1 }],
    ['qa가 글자가 아님', { ...good, type: 'wrong_answer', qa: { question: 1, answer: '답' } }],
    ['질문 501자', { ...good, type: 'wrong_answer', qa: { question: '가'.repeat(501), answer: '답' } }],
    ['답 5001자', { ...good, type: 'wrong_answer', qa: { question: '질문', answer: '가'.repeat(5001) } }],
    ['깨진 JSON', '{"message":'],
    ['null', 'null'],
    ['빈 본문', ''],
    ['너무 큰 본문', { ...good, page: 'a'.repeat(60_000) }],
  ])('400: %s', async (_, body) => {
    expect(await post(body)).toEqual(fail(400));
  });

  test('폼도 JSON도 아니면 400', async () => {
    expect(await post(undefined, { headers: { 'content-type': 'text/plain' } })).toEqual(fail(400));
  });

  test.each(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'])('%s가 없으면 502', async (name) => {
    expect(await post(undefined, { env: { [name]: undefined } })).toEqual(fail(502));
    expect(await post(undefined, { env: { [name]: '' } })).toEqual(fail(502));
  });
});

describe('텔레그램이 실패하면 502', () => {
  test.each<[string, typeof fetch]>([
    ['401', async () => Response.json({ ok: false, description: `bot${TOKEN}` }, { status: 401 })],
    ['ok: false', async () => Response.json({ ok: false })],
    ['JSON이 아님', async () => new Response('<html>')],
    ['연결 오류', async (url) => Promise.reject(new Error(`연결 실패: ${url}`))],
  ])('%s', async (_, answer) => {
    telegram.mockImplementation(answer);
    expect(await post()).toEqual(fail(502));
  });

  test('8초 안에 답이 없음', async () => {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
    telegram.mockImplementation(
      (_, init) =>
        new Promise((_, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
          timer.abort();
        }),
    );
    expect(await post()).toEqual(fail(502));
    expect(timeout).toHaveBeenCalledWith(8000);
    timeout.mockRestore();
  });
});

test('같은 IP는 1분에 3번까지, 막힌 시도는 기다리는 시간을 늘리지 않는다', async () => {
  for (let i = 0; i < 3; i += 1) expect(await post()).toEqual(ok);
  vi.setSystemTime(new Date('2026-12-25T04:30:59Z'));
  expect(await post()).toEqual(fail(429));
  expect(telegram).toHaveBeenCalledTimes(3);
  expect(await post(undefined, { headers: { 'x-forwarded-for': '198.51.100.1' } })).toEqual(ok);
  vi.setSystemTime(new Date('2026-12-25T04:31:00Z'));
  expect(await post()).toEqual(ok);
});

test('이용자가 꾸밀 수 있는 다른 머리말로는 횟수를 피하지 못한다', async () => {
  // Vercel이 덮어쓰는 것은 x-forwarded-for다. 이용자가 보낸 다른 머리말은 믿지 않는다.
  for (let i = 0; i < 3; i += 1) expect(await post()).toEqual(ok);
  for (const name of ['cf-connecting-ip', 'x-real-ip', 'x-client-ip', 'forwarded']) {
    expect(await post(undefined, { headers: { [name]: '198.51.100.7' } }), name).toEqual(fail(429));
  }
});

test('Vercel이 만든 자바스크립트가 서로를 찾을 수 있다', () => {
  // Vercel은 이 tsconfig로 .ts를 .js로 바꾼다. import의 .ts가 그대로 남으면 올린 뒤 모든 문의가 실패한다.
  const root = path.join(import.meta.dirname, '..');
  const { options } = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root);
  for (const file of ['api/contact.ts', 'src/lib/contact.ts', 'src/lib/privacy.ts']) {
    const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { ...options, noEmit: false } });
    expect(outputText, file).not.toMatch(/from ['"][^'"]+\.ts['"]/);
  }
});

describe('스크립트 없이 보낸 폼은 문의 화면으로 돌려보낸다', () => {
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();
  const back = (hash: string) => ({ status: 303, body: '', location: `${SITE}/contact#${hash}` });
  const good = { type: 'trouble', message: SECRET_WORDS, reply: '', website: '' };

  test('보냄', async () => {
    expect(await post(form(good), { headers })).toEqual(back('sent'));
    expect(sent()[0].text).toBe(`[LawBot] 불편 문의\n\n${SECRET_WORDS}\n\n연락처: 없음\n보던 화면: 모름`);
  });

  test('한글 2000자도 받는다', async () => {
    expect(await post(form({ ...good, message: '가'.repeat(2000) }), { headers })).toEqual(back('sent'));
  });

  test('실패한 까닭을 주소의 # 뒤에 적는다', async () => {
    expect(await post(form({ ...good, message: '짧다' }), { headers })).toEqual(back('invalid'));
    expect(await post(form(good), { headers, env: { TELEGRAM_BOT_TOKEN: '' } })).toEqual(back('failed'));
    for (let i = 0; i < 3; i += 1) await post(form(good), { headers });
    expect(await post(form(good), { headers })).toEqual(back('busy'));
  });
});
