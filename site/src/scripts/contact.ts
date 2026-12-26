// 문의를 보낸다. 스크립트가 없으면 폼이 스스로 보내고, 있으면 화면을 옮기지 않고 결과를 알려 준다.
import {
  CONTACT_TYPES,
  isTooShort,
  LIMITS,
  pagePath,
  PROBLEMS,
  type ContactRequest,
  type ContactType,
  type Problem,
  type QA,
} from '../lib/contact.ts';
import { hasPrivate, maskPrivate } from '../lib/privacy.ts';
import { received } from './handoff.ts';

/** 함수가 텔레그램의 답을 기다리는 시간(8초씩, 길면 세 번)보다 길게 */
const TIMEOUT_MS = 30_000;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = document.querySelector<HTMLFormElement>('form')!;
const message = byId<HTMLTextAreaElement>('message');
const reply = byId<HTMLInputElement>('reply');
const website = form.querySelector<HTMLInputElement>('[name=website]')!;
const error = byId('message-error');
const personal = byId('personal');
const status = byId('status');

/** 답변 화면이 넘긴 질문과 답. 푸는 데 시간이 걸려 화면이 뜬 뒤에 채워진다. */
let report: QA | undefined;
let page = previousPage();
let sending = false;
/** 이용자가 종류를 직접 골랐나 */
let picked = false;

const type = () => new FormData(form).get('type') as ContactType;

/** 번호와 메일 주소는 가려서 보여 주고 보낸다 */
async function readReport(): Promise<QA | undefined> {
  const { question, answer } = (await received()).report ?? {};
  if (typeof question !== 'string' || typeof answer !== 'string') return undefined;
  if (!question.trim() || !answer.trim()) return undefined;
  return { question: cut(maskPrivate(question), LIMITS.question), answer: cut(maskPrivate(answer), LIMITS.answer) };
}

/** 이모지를 쪼개지 않고 자른다 */
function cut(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/** 이 사이트에서 바로 앞에 보던 화면 */
function previousPage(): string | undefined {
  if (!document.referrer) return undefined;
  const { origin, pathname } = new URL(document.referrer);
  return origin === location.origin && pathname !== location.pathname ? pagePath(pathname) : undefined;
}

function showPage(): void {
  if (!page) return;
  byId('page').querySelector('span')!.textContent = page;
  byId('page').hidden = false;
}

function showReport(qa: QA): void {
  const box = byId<HTMLTemplateElement>('report').content.firstElementChild!.cloneNode(true) as HTMLElement;
  box.querySelector('[data-part=question]')!.textContent = qa.question;
  box.querySelector('[data-part=answer]')!.textContent = qa.answer;
  form.querySelector('fieldset')!.after(box);
  const update = () => (box.hidden = type() !== 'wrong_answer');
  form.addEventListener('change', update);
  update();
}

function pickWrong(): void {
  form.querySelector<HTMLInputElement>('[value=wrong_answer]')!.checked = true;
}

function read(): ContactRequest {
  const consent = form.querySelector<HTMLInputElement>('[name=consent]')?.checked;
  return {
    type: type(),
    message: message.value,
    reply: reply.value,
    page,
    website: website.value,
    ...(report && consent && type() === 'wrong_answer' && { qa: report }),
  };
}

async function post(body: ContactRequest): Promise<'sent' | Problem> {
  try {
    const response = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout?.(TIMEOUT_MS),
    });
    if (response.status === 400) return 'invalid';
    if (response.status === 429) return 'busy';
    if ((await response.json()).ok === true) return 'sent';
  } catch {
    // 끊긴 연결, 시간 초과, 함수가 없는 서버의 HTML 답
  }
  return 'failed';
}

function markInvalid(invalid: boolean): void {
  error.hidden = !invalid;
  if (invalid) message.setAttribute('aria-invalid', 'true');
  else message.removeAttribute('aria-invalid');
  message.setAttribute('aria-describedby', invalid ? 'message-error message-help' : 'message-help');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending) return;
  if (isTooShort(message.value)) {
    markInvalid(true);
    message.focus();
    return;
  }
  sending = true;
  status.textContent = '보내는 중입니다.';
  const result = await post(read());
  sending = false;
  if (result !== 'sent') {
    status.textContent = `${PROBLEMS[result]} 쓴 글은 그대로 있습니다.`;
    return;
  }
  form.reset();
  const sent = byId('sent');
  sent.dataset.shown = '';
  sent.querySelector('h2')!.focus();
});

function showPersonal(): void {
  const text = hasPrivate(message.value)
    ? '전화번호나 주민등록번호, 메일 주소처럼 보이는 글이 있습니다. 이런 글은 적지 않아도 됩니다.'
    : '';
  // 글자마다 다시 읽어 주지 않게 바뀔 때만 넣는다
  if (personal.textContent !== text) personal.textContent = text;
}

message.addEventListener('input', () => {
  if (!error.hidden && !isTooShort(message.value)) markInvalid(false);
  showPersonal();
});

// 브라우저가 쓴 글을 프로필 파일에 적어 두었다가 되살리지 않게 한다. 스크립트가 없을 때는 뒤로 가면 글이 남아야 해서 여기서 끈다.
form.autocomplete = 'off';
form.noValidate = true;
form.querySelector('fieldset')!.addEventListener('change', () => (picked = true));
// 안내, 글, 바로잡음의 "틀린 내용 알리기"에서 왔다
if (location.hash === '#wrong') pickWrong();
showPersonal();
showPage();
void readReport().then((qa) => {
  if (!qa || sending || 'shown' in byId('sent').dataset) return;
  report = qa;
  page = '/ask';
  if (!picked) pickWrong();
  showReport(qa);
  showPage();
});
