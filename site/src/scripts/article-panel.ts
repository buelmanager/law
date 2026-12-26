// 근거의 조문을 연다. 1024px부터는 본문 오른쪽 칸, 그보다 좁으면 전체 화면(모달)이다.
// 여는 동안 방문 기록이 하나 늘어 뒤로 가기로 닫힌다. 주소는 바뀌지 않는다.
import { findQuote } from '../lib/quote.ts';
import type { Source } from '../lib/types.ts';

const panel = document.querySelector<HTMLDialogElement>('#article')!;
const part = (name: string) => panel.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
const wide = matchMedia('(min-width: 1024px)');

/** 마지막으로 누른 근거. 앞으로 가기로 다시 열 때도 쓴다. */
let trigger: HTMLElement | undefined;
let shown = false;
/** 뒤로 가기를 부르고 popstate를 기다리는 동안. 이때 또 부르면 보던 화면을 떠난다. */
let closing = false;
/** 닫는 동안 누른 다른 근거를 여는 일 */
let next: (() => void) | undefined;
/** 닫기를 누른 일. 바로 이어진 누름이 그 아래에 드러난 링크로 가지 않게 견준다. */
let closePress: MouseEvent | undefined;

/** 화면에 한 번씩만 실어 둔 근거(Sources.astro)의 번호와 내용 */
export const sources = new Map(
  [...document.querySelectorAll<HTMLElement>('article[data-source]')].map((el): [string, Source] => {
    const text = (name: string) => el.querySelector(`[data-of="${name}"]`)!.textContent!;
    return [el.dataset.source!, { title: text('title'), text: text('text'), date: text('date'), url: text('url') }];
  }),
);

export function openArticle(source: Source, quote: string | string[], from: HTMLElement): void {
  if (closing) {
    next = () => openArticle(source, quote, from);
    return;
  }
  closePress = undefined;
  setCited(false);
  trigger = from;
  part('title').textContent = source.title;
  part('date').textContent = source.date;
  part('text').replaceChildren(...paragraphs(source.text, [quote].flat()));
  part('link').setAttribute('href', source.url);
  if (!history.state?.article) {
    // 닫을 때 브라우저가 처음 연 높이로 되돌리지 않게, 돌아올 기록에서만 자리 기억을 끈다
    history.scrollRestoration = 'manual';
    history.pushState({ ...history.state, article: true }, '');
    history.scrollRestoration = 'auto';
  }
  show();
}

/** 줄마다 문단으로 나누고 인용한 구절에 형광펜을 칠한다 */
export function paragraphs(text: string, quotes: string[]): HTMLElement[] {
  const ranges = quotes
    .map((quote) => findQuote(text, quote))
    .filter((range) => range !== undefined)
    .sort(([a], [b]) => a - b);
  const lines = text.split('\n');
  const indents = lines.map((line) => line.search(/\S|$/));
  let at = 0;
  const result = lines.map((line, i) => {
    const p = document.createElement('p');
    // 호는 두 칸, 목은 네 칸 들어가 있다
    p.style.paddingLeft = `${indents[i]! / 2}em`;
    let done = 0;
    for (const [start, end] of ranges) {
      const from = Math.min(Math.max(start - at, done), line.length);
      const to = Math.min(Math.max(end - at, done), line.length);
      if (to <= from) continue;
      const mark = document.createElement('mark');
      mark.textContent = line.slice(from, to);
      p.append(line.slice(done, from), mark);
      p.className = 'cited';
      done = to;
    }
    p.append(line.slice(done));
    at += line.length + 1;
    return p;
  });
  // 인용한 목을 이끄는 호, 호를 이끄는 항도 함께 읽어야 뜻이 통한다
  result.forEach((p, from) => {
    if (!p.querySelector('mark')) return;
    let indent = indents[from]!;
    for (let i = from - 1; indent > 0 && i >= 0; i -= 1) {
      if (indents[i]! >= indent) continue;
      indent = indents[i]!;
      result[i]!.className = 'cited';
    }
  });
  return result;
}

/** 누른 근거와 그 문장에 열려 있다는 표시를 한다 */
function setCited(on: boolean): void {
  trigger?.setAttribute('aria-expanded', String(on));
  trigger?.closest('.claim')?.toggleAttribute('data-cited', on);
}

/** 화면에 보이는 것 가운데 자리를 지킬 하나. 누른 근거가 보이면 그것, 아니면 읽고 있던 글. */
function anchor(): Element {
  const { top, bottom } = trigger!.getBoundingClientRect();
  if (bottom > 0 && top < innerHeight) return trigger!;
  const main = document.querySelector('main')!;
  const x = main.getBoundingClientRect().left + 1;
  const seen = [0.2, 0.35, 0.5, 0.65, 0.8].map((y) => document.elementFromPoint(x, innerHeight * y));
  return seen.find((el) => el && el !== main && main.contains(el)) ?? trigger!;
}

/** 오른쪽 칸이 생기거나 없어져 본문 너비가 바뀌어도 보던 것은 그 높이에 둔다 */
function keepInPlace(change: () => void): void {
  const el = anchor();
  const before = el.getBoundingClientRect().top;
  change();
  scrollBy(0, el.getBoundingClientRect().top - before);
}

function show(): void {
  shown = true;
  keepInPlace(() => {
    if (!panel.open) wide.matches ? panel.show() : panel.showModal();
  });
  setCited(true);
  part('title').focus({ preventScroll: true });
  // 긴 조문에서 인용한 구절이 아래에 있으면 보이는 곳까지 내린다
  const mark = panel.querySelector('mark');
  const y = mark?.offsetTop ?? 0;
  panel.scrollTop = y > panel.clientHeight * 0.55 ? y - panel.clientHeight * 0.35 : 0;
}

function hide(): void {
  if (!shown) return;
  shown = false;
  const active = document.activeElement;
  const elsewhere = active && active !== document.body && !panel.contains(active) && active !== trigger;
  keepInPlace(() => panel.close());
  setCited(false);
  // 오른쪽 칸을 둔 채 본문의 다른 곳을 쓰고 있었으면 그 자리에 둔다
  if (elsewhere) (active as HTMLElement).focus({ preventScroll: true });
  else trigger!.focus({ preventScroll: true });
}

/** 닫기는 모두 뒤로 가기로 한다. 그래야 방문 기록이 쌓이지 않는다. */
function close(): void {
  if (closing) return;
  if (!history.state?.article) return hide();
  closing = true;
  history.back();
}

addEventListener('popstate', () => {
  closing = false;
  if (!history.state?.article) {
    hide();
    history.scrollRestoration = 'auto';
    next?.();
    next = undefined;
  } else if (trigger?.isConnected) show();
  else close();
});
// 조문을 연 채 다른 화면에 갔다 왔다. 보여 줄 조문이 없으니 열기 전 기록으로 돌아간다.
if (history.state?.article) close();

panel.addEventListener('cancel', (event) => {
  event.preventDefault();
  close();
});
// 브라우저가 cancel을 건너뛰고 닫았을 때
panel.addEventListener('close', () => {
  if (shown && !panel.open) close();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && shown && !panel.matches(':modal') && !event.isComposing) close();
});
part('close').addEventListener('click', (event) => {
  closePress = event;
  close();
});
// 닫기를 연달아 누르면 뒤의 누름은 삼킨다. 0.5초 안에 같은 자리를(자판이면 자판으로) 또 누른 것만 본다.
for (const type of ['mousedown', 'click'] as const) {
  document.addEventListener(
    type,
    (event) => {
      if (!closePress || event.timeStamp - closePress.timeStamp > 500) return;
      const near = Math.hypot(event.clientX - closePress.clientX, event.clientY - closePress.clientY) < 24;
      const byKey = closePress.detail === 0;
      if (byKey ? event.detail !== 0 : event.detail === 0 || !near) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
wide.addEventListener('change', () => {
  if (!shown) return;
  panel.close();
  show();
});

document.addEventListener('click', (event) => {
  const cite = event.target instanceof Element && event.target.closest<HTMLElement>('a[data-quotes]');
  // 새 탭으로 열려는 누르기는 링크 그대로 둔다
  if (!cite || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const { article, source, quotes } = cite.dataset;
  openArticle(article ? JSON.parse(article) : sources.get(source!)!, JSON.parse(quotes!), cite);
});
