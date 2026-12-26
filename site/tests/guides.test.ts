import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import stories from '../src/data/stories.json' with { type: 'json' };
import { pickResult, type Guide, type P, type Result } from '../src/lib/guide.ts';
import { assertQuote, getSource, hasQuote } from '../src/lib/laws.ts';
import type { Area, Cite } from '../src/lib/types.ts';
import { DATE, expectPlain, missing } from './prose.ts';

const DIR = path.join(import.meta.dirname, '../src/content/guides');
const REVIEW = path.join(import.meta.dirname, '../docs/guide-review.md');
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((file) => file.endsWith('.json')) : [];
const guides = files.map((file) => JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')) as Guide);
/** 검토 기록의 표에서 제목 아래 줄들을 칸으로 나눠 읽는다 */
function table(heading: string): string[][] {
  const text = fs.readFileSync(REVIEW, 'utf8').split(/^## /m).find((part) => part.startsWith(heading));
  if (!text) throw new Error(`검토 기록에 "${heading}"가 없다`);
  const rows = text.split('\n').filter((line) => line.startsWith('| ')).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  return rows.slice(1);
}
const skipped = table('화면에 적지 않은 예외');
const partial = table('일부만 적은 예외');
const dates = table('날짜가 박힌 말');
const folded = table('접어 둔 기한');

const TITLES: Record<Area, string[]> = {
  labor: ['퇴직금을 아직 못 받았어요', '월급이 안 들어와요', '내일부터 나오지 말래요', '야근수당을 안 줘요', '상사가 괴롭혀요'],
  housing: [
    '집주인이 보증금을 안 돌려줘요',
    '보일러가 고장 났어요',
    '전세금을 올려 달래요',
    '집주인이 들어와 산다고 나가래요',
    '전셋집이 경매에 넘어갔어요',
  ],
  consumer: [
    '온라인으로 산 옷을 환불하고 싶어요',
    '헬스장 환불을 안 해줘요',
    '받은 물건이 고장 났어요',
    '반품했는데 돈을 안 돌려줘요',
    '방문판매로 산 걸 취소하고 싶어요',
  ],
  traffic: ['뺑소니를 당했어요', '보험 접수를 안 해줘요', '주차해 둔 차를 긁고 갔어요', '치료비가 급해요', '음주운전에 걸렸어요'],
};

const blocks = (r: Result) => [
  ...r.steps.map(({ title, body, more = [] }) => ({ head: title, body: [...body, ...more] })),
  ...r.deadlines.map(({ at, body }) => ({ head: at, body })),
];
const paragraphs = (r: Result): P[] => [...r.conclusion, ...blocks(r).flatMap(({ body }) => body)];
const cites = (g: Guide): Cite[] => g.results.flatMap(paragraphs).flatMap((p) => p.cites);
/** 근거를 붙일 수 없는 자리의 글. 숫자가 이 안내가 인용한 조문에 있어야 한다. */
const plain = (g: Guide) => [
  g.title,
  g.lead ?? '',
  ...g.questions.flatMap((q) => [q.text, q.why ?? '', ...q.options.flatMap((o) => [o.label, o.hint ?? ''])]),
];
const every = (g: Guide) => [...plain(g), ...g.results.flatMap((r) => [...paragraphs(r).map((p) => p.text), ...blocks(r).map((b) => b.head)])];

function combos(g: Guide): Record<string, string>[] {
  return g.questions.reduce<Record<string, string>[]>(
    (list, q) => list.flatMap((answers) => q.options.map(({ value }) => ({ ...answers, [q.id]: value }))),
    [{}],
  );
}

interface Clause {
  no: string;
  lead: string;
  items: string[];
}
/** 조문을 항으로(부칙은 조로), 항을 본문과 호로 나눈다 */
function clauses(text: string): Clause[] {
  const list: Clause[] = [];
  for (const line of text.split('\n')) {
    const no = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮'.indexOf(line.trim()[0] ?? '') + 1;
    const rule = /^제\d+조(의\d+)?(?=\()/.exec(line)?.[0];
    if (no > 0 || rule || list.length === 0) list.push({ no: no > 0 ? ` 제${no}항` : rule ? ` ${rule}` : '', lead: line, items: [] });
    else if (/^\s+\d+(의\d+)?\./.test(line)) list.at(-1)!.items.push(line);
    else if (list.at(-1)!.items.length > 0) list.at(-1)!.items.push(`${list.at(-1)!.items.pop()}\n${line}`);
    else list.at(-1)!.lead += `\n${line}`;
  }
  return list;
}
const EXCEPTION = /다만,|그러나 /;
/** 인용한 항의 예외("다만", "그러나") 가운데 안내에서 인용하지도, 뺀 이유를 적지도 않은 것 */
function ignored(g: Guide): string[] {
  const used = cites(g);
  const found = new Set<string>();
  for (const { source, quote } of used) {
    for (const { no, lead, items } of clauses(getSource(source).text)) {
      const inItem = items.filter((item) => hasQuote(item, quote));
      if (!hasQuote([lead, ...items].join('\n'), quote)) continue;
      const parts = [{ text: lead, more: /각 (호|목)/.test(lead.slice(lead.search(EXCEPTION))) ? items : [] }, ...inItem.map((text) => ({ text, more: [] }))];
      for (const { text, more } of parts) {
        const at = text.search(EXCEPTION);
        if (at < 0) continue;
        const exception = [text.slice(at), ...more].join('\n');
        if (!used.some((c) => c.source === source && hasQuote(exception, c.quote))) found.add(`${source}${no}`);
      }
    }
  }
  return [...found].filter((id) => !skipped.some(([slug, source]) => slug === g.slug && source === id));
}

/** 인용한 항의 예외에 호가 여러 개일 때, 안내에서 인용하지 않은 호. "조문 항 → 1, 3호" 꼴로 모은다. */
function unquoted(g: Guide): string[][] {
  const used = cites(g);
  const found = new Map<string, string>();
  for (const { source, quote } of used)
    for (const { no, lead, items } of clauses(getSource(source).text)) {
      const at = lead.search(EXCEPTION);
      if (at < 0 || !/각 호/.test(lead.slice(at)) || !hasQuote([lead, ...items].join('\n'), quote)) continue;
      const left = items.filter((item) => !used.some((c) => c.source === source && hasQuote(item, c.quote)));
      const id = `${source}${no}`;
      if (left.length > 0 && !skipped.some(([slug, s]) => slug === g.slug && s === id))
        found.set(id, left.map((item) => item.trim().split('.')[0]).join(', '));
    }
  return [...found].map(([id, left]) => [g.slug, id, left]).sort();
}

const PERIOD = /\d+(영업일|일|주|개월|년)/g;
const PENALTY = /(\d+년 이상 )?\d+년 (이상|이하)의 (유기)?(징역|금고)/g;
const periods = (texts: string[]): string[] => texts.join(' ').replace(DATE, '').replace(PENALTY, '').match(PERIOD) ?? [];
/** 펼쳐야만 보이는 기한. 같은 결과의 결론, 할 일의 핵심, 기한 칸에 없는 것이다. */
function hidden(g: Guide): string[] {
  const found = g.results.flatMap((r) => {
    const shown = periods([
      ...r.conclusion.map((p) => p.text),
      ...r.steps.flatMap(({ title, body }) => [title, ...body.map((p) => p.text)]),
      ...r.deadlines.flatMap(({ at, body }) => [at, ...body.map((p) => p.text)]),
    ]);
    return periods(r.steps.flatMap(({ more = [] }) => more.map((p) => p.text))).filter((period) => !shown.includes(period));
  });
  return [...new Set(found)].sort();
}

test('안내가 20개이고 분야마다 정한 5개다', () => {
  expect(guides).toHaveLength(20);
  for (const area of Object.keys(TITLES) as Area[])
    expect(guides.filter((g) => g.area === area).map((g) => g.title).sort()).toEqual([...TITLES[area]].sort());
});

test('파일 이름과 slug가 같고, 이어 놓은 사연이 있다', () => {
  expect(files.map((file) => file.replace('.json', ''))).toEqual(guides.map((g) => g.slug));
  for (const { slug, related } of guides) {
    expect(slug).toMatch(/^[a-z]+(-[a-z]+)*$/);
    expect(related.filter((id) => !stories.some((s) => s.slug === id))).toEqual([]);
  }
});

describe.each(guides.map((g) => [g.title, g] as const))('%s', (_, g) => {
  test('질문은 2~3개이고 마지막 보기는 "모르겠어요"다', () => {
    expect(g.questions.length).toBeGreaterThanOrEqual(2);
    expect(g.questions.length).toBeLessThanOrEqual(3);
    for (const { options } of g.questions) {
      expect(options.at(-1)).toMatchObject({ value: 'idk', label: '모르겠어요' });
      expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    }
  });

  test('질문 id가 겹치지 않는다', () => {
    expect(new Set(g.questions.map((q) => q.id)).size).toBe(g.questions.length);
  });

  test('답 조합마다 결과가 정확히 하나이고, 쓰이지 않는 결과가 없다', () => {
    const used = new Set(combos(g).map((answers) => pickResult(g, answers)));
    expect(used.size).toBe(g.results.length);
  });

  test('when에 없는 질문이나 보기를 적지 않는다', () => {
    for (const { when } of g.results)
      for (const [id, values] of Object.entries(when)) {
        const options = g.questions.find((q) => q.id === id)?.options.map((o) => o.value) ?? [];
        expect(values.filter((v) => !options.includes(v))).toEqual([]);
      }
  });

  test('인용이 모두 본문에 있다', () => {
    for (const cite of cites(g)) expect(() => assertQuote(cite)).not.toThrow();
  });

  test('결론에 근거가 있고, 할 일은 2~4개이고, 물어볼 곳이 있다', () => {
    for (const { conclusion, steps, help } of g.results) {
      expect(conclusion.flatMap((p) => p.cites).length).toBeGreaterThan(0);
      expect(steps.length).toBeGreaterThanOrEqual(2);
      expect(steps.length).toBeLessThanOrEqual(4);
      expect(help.length).toBeGreaterThan(0);
      expect(help.filter((tel) => !['1350', '132', '1372'].includes(tel))).toEqual([]);
    }
  });

  test('숫자가 있는 말은 붙인 조문에 그 숫자가 있다', () => {
    const wrong = [
      ...plain(g).flatMap((text) => missing(text, cites(g).map((c) => c.source))),
      ...g.results.flatMap(paragraphs).flatMap((p) => missing(p.text, p.cites.map((c) => c.source))),
      ...g.results.flatMap(blocks).flatMap((b) => missing(b.head, b.body.flatMap((p) => p.cites.map((c) => c.source)))),
    ];
    expect(wrong).toEqual([]);
  });

  test('인용한 항의 예외를 다루거나 뺀 이유를 적었다', () => {
    expect(ignored(g)).toEqual([]);
  });

  test('예외의 호를 일부만 인용했으면 나머지와 이유를 적었다', () => {
    expect(partial.filter(([slug]) => slug === g.slug).map((row) => row.slice(0, 3)).sort()).toEqual(unquoted(g));
  });

  test('펼쳐야만 보이는 기한은 접어도 되는 이유를 적었다', () => {
    expect(folded.filter(([slug]) => slug === g.slug).map(([, period]) => period).sort()).toEqual(hidden(g));
  });

  test('할 일의 핵심은 짧다', () => {
    const long = g.results.flatMap((r) => r.steps).filter(({ body }) => body.map((p) => p.text).join(' ').length > 170);
    expect([...new Set(long.map(({ title, body }) => `${title}: ${body.map((p) => p.text).join(' ')}`))]).toEqual([]);
  });

  test('쓰지 않기로 한 말이 없다', () => {
    expectPlain(every(g).join('\n'));
  });
});

test('날짜가 박힌 말은 모두 검토 기록의 표에 있다', () => {
  const used = guides.flatMap((g) => every(g).flatMap((text) => text.match(DATE) ?? []).map((date) => `${date} ${g.slug}`));
  expect([...new Set(used)].sort()).toEqual(dates.flatMap(([date, slugs]) => slugs!.split(', ').map((slug) => `${date} ${slug}`)).sort());
});

describe('pickResult', () => {
  const result = { conclusion: [], steps: [], deadlines: [], help: [] } satisfies Omit<Result, 'when'>;
  const guide = (...whens: Result['when'][]): Guide => ({
    slug: 'x',
    area: 'labor',
    title: 'x',
    questions: [{ id: 'a', text: 'a', options: ['yes', 'no', 'idk'].map((value) => ({ value, label: value })) }],
    results: whens.map((when) => ({ when, ...result })),
    related: [],
  });

  test('답에 맞는 하나를 준다', () => {
    expect(pickResult(guide({ a: ['yes'] }, { a: ['no', 'idk'] }), { a: 'idk' }).when).toEqual({ a: ['no', 'idk'] });
  });

  test('맞는 결과가 없거나 둘이면 던진다', () => {
    expect(() => pickResult(guide({ a: ['yes'] }), { a: 'no' })).toThrow('0개');
    expect(() => pickResult(guide({ a: ['yes'] }, {}), { a: 'yes' })).toThrow('2개');
  });

  test('답이 빠졌거나 없는 보기면, 맞는 결과가 있어도 던진다', () => {
    expect(() => pickResult(guide({}), {})).toThrow('a=undefined');
    expect(() => pickResult(guide({}), { a: 'maybe' })).toThrow('a=maybe');
  });
});
