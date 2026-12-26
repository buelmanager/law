// 직접 질문: 보내고, 기다리고, 받은 것을 그린다. 화면의 글은 pages/ask.astro의 template에 있다.
// 대화와 쓰던 글은 이 화면의 기억에만 둔다. 방문 기록이나 저장소에 두면 브라우저를 닫아도 파일에 남는다.
import { citeName, dateLabel } from '../lib/cite-name.ts';
import type { ReportState } from '../lib/contact.ts';
import { hasPrivate, maskPrivate } from '../lib/privacy.ts';
import { sources as shown } from './article-panel.ts';
import {
  askServer,
  MAX_QUESTION,
  sentences,
  toHistory,
  type AskError,
  type AskRequest,
  type AskResult,
  type AskSource,
  type Sentence,
  type Talk,
} from './ask-api.ts';
import { forget, openWith, received } from './handoff.ts';

const LOOKING_MS = 3_000;
const WAKING_MS = 15_000;
const GIVE_UP_MS = 90_000;
/** 이보다 오래 기다려야 하면 분당 횟수가 아니라 하루 횟수를 다 쓴 것이다 */
const LONG_WAIT = 120;

function start(root: HTMLElement): void {
  const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const form = root.querySelector('form')!;
  const box = byId<HTMLTextAreaElement>('question');
  const log = byId('log');
  const error = byId('question-error');
  const guides: { slug: string; title: string; sources: string[] }[] = JSON.parse(root.dataset.guides!);

  /** 답을 받은 대화. 화면의 차례와 같다. */
  const talk: Talk[] = [];
  let waiting = false;

  const template = (id: string) => byId<HTMLTemplateElement>(id).content.cloneNode(true) as DocumentFragment;
  const part = (el: ParentNode, name: string) => el.querySelector<HTMLElement>(`[data-part="${name}"]`)!;

  function addTurn(): HTMLElement {
    // 앞 대화의 보기와 단추는 이제 다른 질문에 붙게 되므로 치운다
    for (const el of log.querySelectorAll('[data-once]')) el.remove();
    const turn = template('t-turn').firstElementChild as HTMLElement;
    log.append(turn);
    root.classList.add('talking');
    box.rows = 2;
    box.placeholder = box.dataset.next!;
    return turn;
  }

  /** 번호를 가린 질문을 보내고 답을 그린다. turn을 주면 그 자리에 다시 묻는다. */
  async function send(question: string, history: AskRequest['history'], force = false, turn = addTurn()): Promise<void> {
    if (waiting) return;
    waiting = true;
    form.querySelector('button')!.setAttribute('aria-disabled', 'true');
    const reply = turn.querySelector<HTMLElement>('.reply')!;
    reply.replaceChildren(template('t-wait'));
    const heading = part(turn, 'question');
    heading.textContent = question;
    part(turn, 'hid').hidden = !question.includes('(번호 가림)');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start' });

    const status = part(reply, 'status');
    const controller = new AbortController();
    const timers = [
      setTimeout(() => (status.textContent = '조문을 찾고 있습니다.'), LOOKING_MS),
      setTimeout(() => (status.textContent = '쉬던 서버를 깨우고 있습니다. 1분쯤 걸릴 수 있습니다.'), WAKING_MS),
      setTimeout(() => controller.abort(), GIVE_UP_MS),
    ];
    let result = await askServer({ question, history, force }, { signal: controller.signal });
    timers.forEach(clearTimeout);
    waiting = false;
    form.querySelector('button')!.removeAttribute('aria-disabled');

    if (result.kind !== 'error') {
      try {
        show(reply, { question, result }, () => {
          talk.pop();
          return send(question, history, true, turn);
        });
        talk.push({ question, result });
        // 고쳐서 다시 물을 만한 질문은 칸에 남긴다. 기다리는 동안 새로 쓴 글도 지우지 않는다.
        const done = result.kind === 'answer' || result.kind === 'clarify';
        if (done && written() === question) box.value = '';
      } catch {
        result = { kind: 'error' }; // 문장이나 근거의 모양이 약속과 다르다
      }
    }
    if (result.kind === 'error') {
      if (!written()) box.value = question;
      // 칸을 고쳤으면 고친 질문을 새로 보낸다
      showError(reply, result, force, () => (written() === question ? send(question, history, force, turn) : submit(turn)));
    }
    check();
  }

  function showError(reply: HTMLElement, { retryAfter = 0 }: AskError, force: boolean, again: () => void): void {
    const kind = retryAfter > LONG_WAIT ? (force ? 'spent-force' : 'spent') : retryAfter ? 'busy' : 'error';
    const view = template(`t-${kind}`);
    const wait = part(view, 'wait');
    if (wait) wait.textContent = duration(retryAfter);
    view.querySelector('[data-do="again"]')?.addEventListener('click', again);
    reply.replaceChildren(view);
  }

  function show(reply: HTMLElement, { question, result: raw }: Talk, force: () => void): void {
    const result = { ...raw, sources: raw.sources.map((source) => ({ ...source, url: safe(source.url) })) };
    const view = template(`t-${result.kind}`);
    const sources = new Map(result.sources.map((source) => [source.id, source]));
    for (const { id, kind, title, text, date, url } of result.sources) {
      shown.set(id, { title: kind === '해석례' ? `법제처 ${id}` : `${id}(${title})`, text, date: dateLabel(kind, date), url });
    }

    if (result.kind === 'answer') {
      const provisos = provisosOf(result);
      part(view, 'conclusion').append(
        ...result.conclusion.map((sentence) => claim(sentence, sources)),
        ...caveats([...new Set(result.sources.map(({ scope }) => scope ?? ''))], provisos.conclusion),
      );
      for (const name of ['steps', 'notes'] as const) {
        const section = part(view, name);
        fill(view, name, result[name].map((sentence) => item(claim(sentence, sources))));
        section.append(...caveats([], provisos[name]));
      }
      fill(view, 'sources', result.sources.map((source) => sourceItem(source, quotesOf(result, source.id))));
    } else if (result.kind === 'limited' || result.kind === 'not_found') {
      fill(view, 'sources', result.sources.map((source) => {
        const li = sourceItem(source, []);
        li.append(...caveats([source.scope ?? ''], [source]));
        return li;
      }));
      fill(view, 'guides', related(result.sources).map(({ slug, title }) => item(link(`/guide/${slug}`, title))));
    } else if (result.kind === 'clarify') {
      const options = part(view, 'options');
      options.dataset.once = '';
      options.append(...result.options.map((text) => item(optionButton(text))));
    }

    view.querySelector('[data-do="report"]')?.addEventListener('click', () => {
      openWith('/contact', { report: { question, answer: reportText(result) } } satisfies ReportState);
    });
    view.querySelector('[data-do="force"]')?.addEventListener('click', force);
    for (const example of view.querySelectorAll('[data-do="example"]')) {
      example.addEventListener('click', () => {
        box.value = example.textContent!.trim();
        check();
        box.focus();
      });
    }
    reply.replaceChildren(view);
  }

  function optionButton(text: string): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'option';
    button.textContent = text;
    button.addEventListener('click', () => waiting || send(text, toHistory(talk)));
    return button;
  }

  /** 찾은 조문을 많이 인용한 안내 둘 */
  function related(found: AskSource[]) {
    const count = ({ sources }: (typeof guides)[number]) => found.filter(({ id }) => sources.includes(id)).length;
    return guides
      .filter(count)
      .sort((a, b) => count(b) - count(a))
      .slice(0, 2);
  }

  function markWrong(text: string): void {
    error.textContent = text;
    error.hidden = !text;
    if (text) box.setAttribute('aria-invalid', 'true');
    else box.removeAttribute('aria-invalid');
    box.setAttribute('aria-describedby', text ? 'question-error question-help' : 'question-help');
  }

  /** 가릴 것이 있으면 보내기 전에 가린 모양을 그대로 보여 준다 */
  function check(): void {
    const personal = hasPrivate(box.value);
    const text = personal ? '전화번호, 주민등록번호, 계좌번호, 메일 주소처럼 보이는 글자가 있어 이렇게 가리고 보냅니다.' : '';
    // 글자마다 다시 읽어 주지 않게 바뀔 때만 넣는다
    if (byId('personal').textContent !== text) byId('personal').textContent = text;
    byId('masked').textContent = personal ? maskPrivate(box.value) : '';
    byId('masked').hidden = !personal;
  }

  /** 칸에 쓴 질문. 번호는 가린다. */
  const written = () => maskPrivate(box.value).trim();

  function submit(turn?: HTMLElement): void {
    if (waiting) return;
    const question = written();
    const { length } = [...question];
    if (!length || length > MAX_QUESTION) {
      markWrong(length ? `${MAX_QUESTION}자까지 보낼 수 있습니다. 지금 ${length}자입니다.` : '질문을 적어 주세요.');
      box.focus();
      return;
    }
    markWrong('');
    byId('moved').hidden = true;
    void send(question, toHistory(talk), false, turn);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  box.addEventListener('input', () => {
    if (!error.hidden) markWrong('');
    check();
  });
  root.querySelector('.again')!.addEventListener('click', forget);

  void received().then(({ question }) => {
    // 그사이 쓰기 시작했거나 보냈으면 그것이 먼저다
    if (typeof question !== 'string' || !question.trim() || box.value || log.childElementCount > 0) return;
    box.value = question;
    byId('moved').hidden = false;
    box.focus();
    check();
  });
  check();
}

/** 문장 하나와 그 근거. 안내 화면의 Claims.astro와 같은 모양이다. */
function claim({ text, cites }: Sentence, sources: Map<string, AskSource>): HTMLElement {
  const box = element('div', 'claim');
  const p = element('p');
  p.append(element('span', 'claim-text', text));
  box.append(p);
  const ids = [...new Set(cites.map(({ source_id }) => source_id))].filter((id) => sources.has(id));
  if (ids.length > 0) {
    const row = element('div', 'cites');
    row.append(
      ...ids.map((id) => {
        const quotes = cites.filter(({ source_id }) => source_id === id).map(({ quote }) => quote);
        const source = sources.get(id)!;
        return cite(source, quotes, source.kind === '조문' ? citeName(id, source.text, quotes) : `${id} 요지`);
      }),
    );
    box.append(row);
  }
  return box;
}

function cite(source: AskSource, quotes: string[], label: string): HTMLElement {
  const a = link(source.url, label, 'cite');
  a.dataset.source = source.id;
  a.dataset.quotes = JSON.stringify(quotes);
  return a;
}

/** 근거 하나 */
function sourceItem(source: AskSource, quotes: string[]): HTMLElement {
  const li = item(cite(source, quotes, shown.get(source.id)!.title));
  if (source.kind !== '조문') li.append(element('p', 'soft', shown.get(source.id)!.date));
  if (source.delegated) li.append(element('p', 'soft', '자세한 기준은 대통령령 같은 다른 법령이 따로 정합니다.'));
  return li;
}

type Part = 'conclusion' | 'steps' | 'notes';
/** 예외가 있는 근거를, 그 근거를 처음 인용한 자리로 나눈다 */
function provisosOf(result: AskResult): Record<Part, AskSource[]> {
  const parts: Record<Part, AskSource[]> = { conclusion: [], steps: [], notes: [] };
  for (const source of result.sources) {
    const cited = (['conclusion', 'steps', 'notes'] as const).find((name) =>
      result[name].some(({ cites }) => cites.some(({ source_id }) => source_id === source.id)),
    );
    parts[cited ?? 'conclusion'].push(source);
  }
  return parts;
}

/** 적용 범위와 예외. 문장 바로 아래에 펼친 채로 둔다. */
function caveats(scopes: string[], sources: AskSource[]): HTMLElement[] {
  const line = (name: string, text: string) => {
    const p = element('p');
    p.append(element('b', '', name), ` ${text}`);
    return p;
  };
  const lines = [
    ...scopes.filter(Boolean).map((scope) => line('적용 범위', scope)),
    ...sources.flatMap(({ id, kind, proviso }) => (proviso ? line(`${kind === '조문' ? citeName(id, '', []) : id}의 예외`, proviso) : [])),
  ];
  if (lines.length === 0) return [];
  const box = element('div', 'caveats');
  box.append(...lines);
  return [box];
}

const quotesOf = (result: AskResult, id: string) =>
  sentences(result).flatMap(({ cites }) => cites.filter(({ source_id }) => source_id === id).map(({ quote }) => quote));

const reportText = (result: AskResult) =>
  [
    ...sentences(result).map(({ text, cites }) => {
      const ids = [...new Set(cites.map(({ source_id }) => source_id))];
      return ids.length > 0 ? `${text} (${ids.join(', ')})` : text;
    }),
    ...new Set(result.sources.flatMap(({ scope }) => (scope ? `적용 범위: ${scope}` : []))),
    ...result.sources.flatMap(({ id, proviso }) => (proviso ? `${id}의 예외: ${proviso}` : [])),
  ].join('\n');

/** 넣을 것이 없으면 제목까지 치운다 */
function fill(view: ParentNode, name: string, items: HTMLElement[]): void {
  const section = view.querySelector(`[data-part="${name}"]`)!;
  if (items.length > 0) section.querySelector('ol, ul')!.append(...items);
  else section.remove();
}

/** 링크에는 https 주소만 넣는다 */
const safe = (url: string) => (url.startsWith('https://') ? url : 'https://www.law.go.kr/');

function element(tag: string, className = '', text = ''): HTMLElement {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
function item(child: Node): HTMLElement {
  const li = element('li');
  li.append(child);
  return li;
}
function link(href: string, text: string, className = 'link'): HTMLElement {
  const a = element('a', className, text);
  a.setAttribute('href', href);
  return a;
}

function duration(seconds: number): string {
  if (seconds <= 60) return `${seconds}초`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)}분`;
  return `${Math.ceil(seconds / 3600)}시간`;
}

// 직접 질문을 켜지 않은 빌드에는 없다
const root = document.querySelector<HTMLElement>('.ask');
if (root) start(root);
