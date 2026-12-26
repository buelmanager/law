// 질문을 하나씩 묻고 답에 맞는 결과를 연다. 글은 모두 HTML에 있고 여기서는 보일 것만 고른다.
import { excerptLines } from '../lib/excerpt.ts';
import { nextQuestion, openResults } from '../lib/guide.ts';
import { paragraphs, sources } from './article-panel.ts';

const root = document.querySelector<HTMLElement>('.guide')!;
const trail = root.querySelector<HTMLElement>('.trail')!;
const flow: Parameters<typeof nextQuestion>[0] & { results: { when: Record<string, string[]> }[] } = JSON.parse(root.dataset.flow!);
const results = [...root.querySelectorAll<HTMLDetailsElement>('.result')];

/** 고른 순서대로 쌓은 답. 이 화면이 떠 있는 동안만 기억하고 주소나 저장소에 남기지 않는다. */
let route: { id: string; value: string }[] = [];
/** 지금 보이는 화면이 답 몇 개를 지나왔나. 방문 기록에도 이 수만 적는다. */
let shown = 0;

/** 화면이 바뀐 직후 이 시간(ms) 안의 누름은 앞 화면을 보고 누른 것이다 */
const SETTLE = 500;
let settledAt = 0;
let byPointer = false;
const settle = () => (settledAt = performance.now() + SETTLE);

const depth = (): number => history.state?.depth ?? 0;
const toAnswers = (steps: typeof route) => Object.fromEntries(steps.map(({ id, value }) => [id, value]));

function restore(): void {
  // 새로고침해서 답을 잊었다. 첫 질문의 기록으로 돌아간다.
  if (depth() > route.length) history.go(-depth());
  // 조문을 여닫은 것이면 다시 그리지 않아야 초점이 누른 근거에 남는다
  else if (depth() !== shown) draw();
}

function draw(): void {
  const forward = depth() > shown;
  shown = depth();
  const answers = toAnswers(route.slice(0, shown));
  const question = nextQuestion(flow, answers);
  const result = question ? undefined : results[flow.results.indexOf(openResults(flow.results, answers)[0]!)];

  for (const item of trail.querySelectorAll<HTMLElement>('.answer')) {
    const id = item.dataset.answer!;
    const label = answers[id] && root.querySelector(`[data-question="${id}"] [data-value="${answers[id]}"] b`)!.textContent!;
    item.hidden = !label;
    item.querySelector('.v')!.textContent = label ?? '';
    // "아니요", "모르겠어요"만으로는 무엇을 고른 것인지 알 수 없다
    item.classList.toggle('vague', !!label && label.length <= 6);
    item.classList.toggle('fresh', forward && id === route[shown - 1]!.id);
  }
  for (const section of root.querySelectorAll<HTMLElement>('.question')) {
    const id = section.dataset.question!;
    section.hidden = id !== question?.id;
    const chosen = route.find((step) => step.id === id)?.value;
    for (const option of section.querySelectorAll<HTMLElement>('.option'))
      option.setAttribute('aria-pressed', String(option.dataset.value === chosen));
  }
  if (question) {
    const { length } = flow.questions;
    const at = flow.questions.indexOf(question) + 1;
    const left = trail.querySelector<HTMLElement>('[data-left]')!;
    trail.querySelector('.count')!.textContent = `질문 ${length}개 중 ${at}번째`;
    left.textContent = `남은 질문 ${length - at}개`;
    left.hidden = at === length;
  }
  for (const item of results) item.open = item === result;
  (result?.querySelector('.run') ?? root).prepend(trail);
  if (result) attachSources(result);

  root.dataset.state = result ? 'done' : 'asking';
  if (byPointer) settle();
  byPointer = false;

  scrollTo(0, 0);
  (result ?? root.querySelector(`[data-question="${question!.id}"]`)!).querySelector<HTMLElement>('h2')!.focus({ preventScroll: true });
}

/** 이 결과가 인용한 조항만 인쇄에 붙이고 구절에 표시한다. 모아 보는 목록도 같은 구절을 연다. */
function attachSources(result: HTMLElement): void {
  const quotes = new Map<string, string[]>();
  for (const { dataset } of result.querySelectorAll<HTMLElement>('.claim .cite')) {
    quotes.set(dataset.source!, [...(quotes.get(dataset.source!) ?? []), ...JSON.parse(dataset.quotes!)]);
  }
  for (const link of result.querySelectorAll<HTMLElement>('.books .cite')) {
    link.dataset.quotes = JSON.stringify(quotes.get(link.dataset.source!));
  }
  for (const article of document.querySelectorAll<HTMLElement>('.sources article')) {
    const id = article.dataset.source!;
    article.hidden = !quotes.has(id);
    if (!article.hidden) article.querySelector('.article-text')!.replaceChildren(...excerpt(sources.get(id)!.text, quotes.get(id)!));
  }
}

const HISTORY = / ?<(개정|신설|\d{4}\.)[^>]*>/g;
/** 인쇄에 남길 줄만 두고, 뺀 자리마다 앞줄 끝(맨 앞이면 다음 줄 머리)에 "(줄임)"을 적는다. <개정 …> 같은 개정 이력도 뺀다. */
function excerpt(text: string, quotes: string[]): HTMLElement[] {
  const lines = paragraphs(text, quotes);
  const keep = excerptLines(text, quotes);
  const kept = lines.filter((_, i) => keep[i]);
  const mark = () => Object.assign(document.createElement('span'), { className: 'cut', textContent: ' (줄임) ' });
  for (const node of kept.flatMap((line) => [...line.childNodes])) {
    if (node instanceof Text) node.data = node.data.replace(HISTORY, '');
  }
  lines.forEach((_, i) => {
    if (keep[i] || (i > 0 && !keep[i - 1])) return;
    if (i > 0) lines[i - 1]!.append(mark());
    else kept[0]?.prepend(mark());
  });
  return kept;
}

function choose(id: string, value: string): void {
  const later = route.slice(shown);
  route = [...route.slice(0, shown), { id, value }];
  // 앞의 답을 고친 것이면 뒤에서 한 답을 이어 붙여 다시 묻지 않는다
  for (;;) {
    const next = nextQuestion(flow, toAnswers(route));
    const kept = later.find((step) => step.id === next?.id);
    if (!kept) break;
    route.push(kept);
  }
  // 답마다 방문 기록을 하나씩 두어 뒤로 가기가 앞 질문이 되게 한다. 돌아가면 맨 위부터 보인다.
  history.scrollRestoration = 'manual';
  for (let i = shown + 1; i <= route.length; i += 1) history.pushState({ depth: i }, '');
  draw();
}

// 두 번 누르거나 다른 보기를 이어 누르면 뒤의 누름이 읽지도 않은 다음 질문에 떨어진다. 자판(detail 0)은 막지 않는다.
for (const type of ['mousedown', 'click'] as const) {
  document.addEventListener(
    type,
    (event) => {
      if (event.detail === 0 || event.timeStamp > settledAt) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('button');
  if (!button) return;
  byPointer = event.detail > 0;
  // 뒤로 가기는 화면이 조금 뒤에 바뀐다. 그사이의 누름도 막는다.
  if (byPointer && !('print' in button.dataset)) settle();
  const question = button.closest<HTMLElement>('.question')?.dataset.question;
  const answer = button.closest<HTMLElement>('.answer')?.dataset.answer;
  if (button.dataset.value) choose(question!, button.dataset.value);
  else if ('back' in button.dataset) history.back();
  else if ('print' in button.dataset) printOut(button.parentElement!.querySelector('.print-help')!);
  // 조문을 연 채로 고치면 조문 몫의 기록 하나를 더 거슬러 간다
  else if (answer) history.go(route.findIndex(({ id }) => id === answer) - shown - (history.state.article ? 1 : 0));
});

// #main으로 옮기면 답의 개수가 없는 방문 기록이 생겨 첫 질문으로 돌아간다. 초점만 보낸다.
document.querySelector('.skip')?.addEventListener('click', (event) => {
  event.preventDefault();
  document.querySelector('main')!.focus();
});

let printing = false;
/** 인쇄 창이 떴다는 신호(beforeprint)가 오지 않으면 다른 길을 알려 준다. iPhone은 Safari의 뒤로 단추를 쓴 뒤에 이 요청을 말없이 버린다. */
function printOut(help: HTMLElement): void {
  printing = false;
  help.textContent = '';
  print();
  setTimeout(() => {
    if (printing) return;
    help.textContent = document.querySelector<HTMLTemplateElement>('#print-help')!.content.textContent;
    help.scrollIntoView({ block: 'center' }); // 휴대폰에서는 브라우저의 아래 막대에 가릴 수 있다
  }, 1000);
}

let opened: HTMLDetailsElement[] = [];
addEventListener('beforeprint', () => {
  printing = true;
  opened = [...root.querySelectorAll<HTMLDetailsElement>('.result[open] .steps .more:not([open])')];
  for (const more of opened) more.open = true;
});
addEventListener('afterprint', () => {
  for (const more of opened) more.open = false;
});

root.dataset.state = 'asking';
addEventListener('popstate', restore);
// 조문을 연 채 새로고침했으면 article-panel이 먼저 한 칸 돌아가고 popstate로 온다
if (!history.state?.article) restore();
