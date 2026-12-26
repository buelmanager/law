import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import corpus from '../../corpus/articles.json' with { type: 'json' };
import { askServer, toHistory, type AskResult } from '../src/scripts/ask-api.ts';
import { citeName } from '../src/lib/cite-name.ts';

const EMPTY = { conclusion: [], steps: [], notes: [], sources: [], options: [], disclaimer: '' };
const answer = (...texts: string[]): AskResult => ({
  ...EMPTY,
  kind: 'answer',
  conclusion: texts.map((text) => ({ text, cites: [] })),
});
let sent: { url: string; body: any }[];
let reply: () => Response | Promise<Response>;

beforeEach(() => {
  sent = [];
  reply = () => Response.json(answer('결론'));
  vi.stubEnv('PUBLIC_API_URL', 'https://api.test');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return reply();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const ask = (question = '질문', history: { question: string; answer: string }[] = [], signal = new AbortController().signal) =>
  askServer({ question, history, force: false }, { signal });

test('PUBLIC_API_URL의 /api/ask로 보내고 답을 그대로 돌려준다', async () => {
  expect(await ask('퇴직금은 언제 받나요?')).toEqual(answer('결론'));
  expect(sent).toEqual([{ url: 'https://api.test/api/ask', body: { question: '퇴직금은 언제 받나요?', history: [], force: false } }]);
});

test('질문도 앞 대화도 번호를 가려서 보낸다', async () => {
  await ask('제 번호는 010-1234-5678', [{ question: '메일 me@example.test', answer: '900101-1234567' }]);
  expect(JSON.stringify(sent[0]!.body)).not.toMatch(/1234|example/);
  expect(sent[0]!.body.question).toBe('제 번호는 (번호 가림)');
});

test('서버의 글자 수 제한을 넘지 않고, 이모지를 쪼개지 않는다', async () => {
  const long = `${'가'.repeat(999)}😀끝`;
  await ask(`${'가'.repeat(499)}😀끝`, [
    { question: long, answer: long },
    { question: long, answer: long },
    { question: '셋째', answer: '답' },
  ]);
  const { question, history } = sent[0]!.body;
  expect(question).toBe('가'.repeat(499));
  expect(history.length).toBe(2);
  expect(history[0].answer).toBe('가'.repeat(999));
  expect(history[1].question).toBe('셋째');
});

test('429는 기다릴 시간을 함께 돌려준다', async () => {
  reply = () => Response.json({ detail: '잠시 뒤에 다시 물어봐 주세요.', retry_after: 42 }, { status: 429 });
  expect(await ask()).toEqual({ kind: 'error', retryAfter: 42 });
  reply = () => new Response('Too many', { status: 429, headers: { 'retry-after': '7' } });
  expect(await ask()).toEqual({ kind: 'error', retryAfter: 7 });
});

test.each<[string, () => Response | Promise<Response>]>([
  ['끊긴 연결', () => Promise.reject(new TypeError('failed'))],
  ['500', () => Response.json({ detail: '' }, { status: 500 })],
  ['깨어나는 서버의 HTML', () => new Response('<html>')],
  ['모르는 kind', () => Response.json({ ...EMPTY, kind: 'toString' })],
  ['모양이 다른 답', () => Response.json({ kind: 'answer' })],
])('%s은 error다', async (_, response) => {
  reply = response;
  expect(await ask()).toEqual({ kind: 'error' });
});

test('그만두면 error다', async () => {
  expect(await ask('질문', [], AbortSignal.abort())).toEqual({ kind: 'error' });
});

test('이어 물을 때는 답하거나 되물은 대화만 두 번까지 보낸다', () => {
  const talk = [
    { question: '첫째', result: answer('가', '나') },
    { question: '둘째', result: answer('다') },
    { question: '날씨', result: { ...EMPTY, kind: 'off_topic' as const } },
    { question: '돈을 못 받았어요', result: { ...EMPTY, kind: 'clarify' as const, options: ['보증금', '환불'] } },
    { question: '막힘', result: { ...EMPTY, kind: 'limited' as const } },
  ];
  expect(toHistory(talk)).toEqual([
    { question: '둘째', answer: '다' },
    { question: '돈을 못 받았어요', answer: '되물음: 보증금, 환불 가운데 무엇인가요?' },
  ]);
});

test('id만으로도 근거의 이름을 만든다', () => {
  const text = '① 사용자는 퇴직금을 지급하여야 한다. 다만, 합의하면 연장할 수 있다.\n② 다른 항이다.';
  expect(citeName('근로자퇴직급여 보장법 제9조', text, ['퇴직금을 지급하여야'])).toBe('퇴직급여법 제9조제1항');
  expect(citeName('근로기준법 시행령 별표 1', '표', [])).toBe('근로기준법 시행령 별표 1');
  // 모든 조문의 id가 법령 이름과 조로 나뉜다
  const wrong = corpus.filter(({ id, law, article }) => !citeName(id, '', []).endsWith(` ${article}`) || id !== `${law} ${article}`);
  expect(wrong).toEqual([]);
});
