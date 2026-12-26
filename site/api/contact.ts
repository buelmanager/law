// 문의를 운영자의 텔레그램 방으로 보내는 Vercel Function(/api/contact).
// 저장도 기록도 하지 않는다. 텔레그램 주소에 봇 키가 들어 있어 오류를 밖으로 내보내면 키가 샌다.
import { CONTACT_TYPES, isTooShort, LIMITS, pagePath, PROBLEMS, type ContactType, type Problem, type QA } from '../src/lib/contact.ts';
import { maskPrivate } from '../src/lib/privacy.ts';

const STATUS = { invalid: 400, busy: 429, failed: 502 } as const satisfies Record<Problem, number>;
/** 한글 7,500자는 JSON으로 23KB, 2,000자는 폼으로 18KB다 */
const MAX_BODY_BYTES = 50_000;
/** 텔레그램이 한 번에 받는 글자 수 */
const TELEGRAM_MAX = 4096;
/** 나눌 때 앞에 붙이는 "(1/2)" 줄의 자리를 뺀 것 */
const PART_MAX = TELEGRAM_MAX - '(1/2)\n'.length;
const TELEGRAM_TIMEOUT_MS = 8000;
const SENDS_PER_MINUTE = 3;

const fail = (status: number) => Response.json({ ok: false }, { status });

export async function POST(request: Request): Promise<Response> {
  const type = request.headers.get('content-type')?.split(';')[0]!.trim().toLowerCase();
  const isForm = type === 'application/x-www-form-urlencoded';
  const { origin } = new URL(request.url);
  if (request.headers.get('origin') !== origin) return isForm ? forbiddenPage() : fail(403);
  if (!isForm && type !== 'application/json') return fail(400);

  const result = await deliver(request, isForm);
  // 스크립트가 없는 브라우저는 문의 화면으로 돌려보내 결과를 보여 준다
  if (isForm) return Response.redirect(`${origin}/contact#${result}`, 303);
  return result === 'sent' ? Response.json({ ok: true }) : fail(STATUS[result]);
}

/** 출처를 알 수 없는 폼. 문의 화면으로 돌려보내지 않고 여기서 끝낸다. */
const forbiddenPage = () =>
  new Response(
    `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>문의</title><p>${PROBLEMS.failed} 뒤로 가기를 누르면 쓴 글이 남아 있습니다.</p></html>`,
    { status: 403, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );

async function deliver(request: Request, isForm: boolean): Promise<'sent' | Problem> {
  const input = await readBody(request, isForm);
  // 숨은 칸을 채운 프로그램에는 보냈다고 답해 다시 시도하지 않게 한다
  if (input && 'website' in input && input.website !== '') return 'sent';
  const contact = input && parse(input);
  if (!contact) return 'invalid';

  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chatId } = process.env;
  if (!token || !chatId) return 'failed';
  // Vercel이 이용자의 IP로 덮어쓰는 머리말이다. 이용자가 꾸며 보낸 값은 여기까지 오지 않는다.
  if (await isBusy(request.headers.get('x-forwarded-for') ?? '')) return 'busy';

  for (const text of split(compose(contact))) {
    if (!(await send(token, chatId, text))) return 'failed';
  }
  return 'sent';
}

async function readBody(request: Request, isForm: boolean): Promise<Record<string, unknown> | undefined> {
  try {
    let text = '';
    let size = 0;
    const decoder = new TextDecoder();
    for await (const chunk of request.body!) {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) return undefined;
      text += decoder.decode(chunk, { stream: true });
    }
    const body: unknown = isForm ? Object.fromEntries(new URLSearchParams(text)) : JSON.parse(text);
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

interface Contact {
  type: ContactType;
  message: string;
  reply: string;
  page?: string;
  qa?: QA;
}

function parse({ type, message, reply = '', page, qa }: Record<string, unknown>): Contact | undefined {
  if (typeof type !== 'string' || !Object.hasOwn(CONTACT_TYPES, type)) return undefined;
  const written = field(message, LIMITS.message);
  // 줄을 바꿔 다른 줄을 꾸미지 못하게 한 줄로 만든다
  const address = field(reply, LIMITS.reply)?.replace(/[\s\x85]+/g, ' ');
  if (written === undefined || isTooShort(written) || address === undefined) return undefined;
  const contact = { type: type as ContactType, message: written, reply: address, page: pagePath(page) };
  if (type !== 'wrong_answer' || qa === undefined) return contact;

  const { question, answer } = (qa ?? {}) as Record<string, unknown>;
  const asked = field(question, LIMITS.question);
  const answered = field(answer, LIMITS.answer);
  return asked && answered ? { ...contact, qa: { question: maskPrivate(asked), answer: maskPrivate(answered) } } : undefined;
}

/** 앞뒤 빈칸을 뗀 글. 글자가 아니거나 길면 undefined */
function field(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\r\n/g, '\n').trim();
  return text.length <= max ? text : undefined;
}

/** 1분 안에 보낸 시각. 키는 IP에 소금을 친 해시이고, 이 함수의 메모리에만 있다. 함수가 여럿 뜨면 저마다 따로 센다. */
const recent = new Map<string, number[]>();
const salt = crypto.randomUUID();

async function isBusy(ip: string): Promise<boolean> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ip));
  const key = new Uint8Array(digest).join();

  const now = Date.now();
  for (const [other, times] of recent) {
    const left = times.filter((time) => now - time < 60_000);
    if (left.length > 0) recent.set(other, left);
    else recent.delete(other);
  }
  const times = recent.get(key) ?? [];
  if (times.length >= SENDS_PER_MINUTE) return true;
  recent.set(key, [...times, now]);
  return false;
}

function compose({ type, message, reply, page, qa }: Contact): string {
  const text = `[LawBot] ${CONTACT_TYPES[type]}

${message}

연락처: ${reply || '없음'}
보던 화면: ${page ?? '모름'}`;
  return qa ? `${text}\n\n질문:\n${qa.question}\n\n답:\n${qa.answer}` : text;
}

/** 텔레그램이 받는 길이로 나눈다. 되도록 줄 끝에서, 아니면 이모지 가운데가 아닌 곳에서 자른다. */
function split(text: string): string[] {
  if (text.length <= TELEGRAM_MAX) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > PART_MAX) {
    let end = rest.lastIndexOf('\n', PART_MAX);
    if (end < PART_MAX / 2) end = /[\uD800-\uDBFF]/.test(rest[PART_MAX - 1]!) ? PART_MAX - 1 : PART_MAX;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  parts.push(rest);
  return parts.map((part, i) => `(${i + 1}/${parts.length})\n${part}`);
}

async function send(token: string, chatId: string, text: string): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // parse_mode를 주지 않아 쓴 글이 꾸밈으로 읽히지 않는다
      body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    const { ok }: { ok?: unknown } = await response.json();
    return response.ok && ok === true;
  } catch {
    return false;
  }
}
