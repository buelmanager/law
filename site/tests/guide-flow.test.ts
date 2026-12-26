import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { citeLabel } from '../src/lib/cite-label.ts';
import { nextQuestion, openResults, pickResult, type Guide } from '../src/lib/guide.ts';

const options = (...values: string[]) => values.map((value) => ({ value, label: value }));
const flow = (...whens: Record<string, string[]>[]): Pick<Guide, 'questions' | 'results'> => ({
  questions: ['a', 'b', 'c'].map((id) => ({ id, text: id, options: options('yes', 'no', 'idk') })),
  results: whens.map((when) => ({ when, conclusion: [], steps: [], deadlines: [], help: [] })),
});
const next = (guide: ReturnType<typeof flow>, answers: Record<string, string>) => nextQuestion(guide, answers)?.id;

test('질문을 차례로 묻고 다 답하면 끝난다', () => {
  const guide = flow({ a: ['yes'], b: ['yes'] }, { a: ['yes'], b: ['no', 'idk'] }, { a: ['no', 'idk'] });
  expect(next(guide, {})).toBe('a');
  expect(next(guide, { a: 'yes' })).toBe('b');
  expect(next(guide, { a: 'yes', b: 'no' })).toBeUndefined();
  expect(openResults(guide.results, { a: 'yes', b: 'no' })).toEqual([guide.results[1]]);
});

test('무엇을 골라도 결과가 같은 질문은 건너뛴다', () => {
  const guide = flow({ a: ['no', 'idk'] }, { a: ['yes'], c: ['yes'] }, { a: ['yes'], c: ['no', 'idk'] });
  expect(next(guide, { a: 'no' })).toBeUndefined();
  expect(next(guide, { a: 'yes' })).toBe('c');
});

const DIR = path.join(import.meta.dirname, '../src/content/guides');
const guides = fs
  .readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file): Guide => JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')));

/** answers에서 시작해 화면이 물을 수 있는 모든 길의 끝 */
function ends(guide: Guide, answers: Record<string, string> = {}): Record<string, string>[] {
  const question = nextQuestion(guide, answers);
  return question ? question.options.flatMap(({ value }) => ends(guide, { ...answers, [question.id]: value })) : [answers];
}
/** 묻지 않은 질문에 넣을 수 있는 모든 답 */
const fill = (guide: Guide, answers: Record<string, string>): Record<string, string>[] =>
  guide.questions.reduce(
    (all, { id, options }) => (id in answers ? all : all.flatMap((some) => options.map(({ value }) => ({ ...some, [id]: value })))),
    [answers],
  );

test.each(guides.map((guide) => [guide.slug, guide] as const))('%s: 어느 길로 가도 결과가 하나고, 건너뛴 질문은 결과를 바꾸지 않는다', (_, guide) => {
  const paths = ends(guide);
  for (const answers of paths) {
    const left = openResults(guide.results, answers);
    expect(left, JSON.stringify(answers)).toHaveLength(1);
    for (const full of fill(guide, answers)) expect(pickResult(guide, full), JSON.stringify(full)).toBe(left[0]);
  }
  // 모든 결과에 닿는다
  expect(new Set(paths.map((answers) => openResults(guide.results, answers)[0]))).toEqual(new Set(guide.results));
});

const label = (source: string, ...quotes: string[]) => citeLabel(source, quotes);
test('근거 이름표는 짧은 법 이름에 항, 호, 단서까지 적는다', () => {
  const pay = '근로자퇴직급여 보장법 제9조';
  expect(label(pay, '14일 이내에 퇴직금을 지급하여야 한다')).toBe('퇴직급여법 제9조제1항');
  expect(label(pay, '당사자 간의 합의에 따라 지급기일을 연장할 수 있다')).toBe('퇴직급여법 제9조제1항 단서');
  expect(label(pay, '당사자 간의 합의에 따라 지급기일을 연장할 수 있다', '14일 이내에 퇴직금을 지급하여야 한다')).toBe(
    '퇴직급여법 제9조제1항·단서',
  );
  const repay = '임금채권보장법 시행령 제9조';
  expect(label(repay, '파산선고등 또는 도산등사실인정이 있은 날부터 2년 이내', '판결등이 있은 날부터 1년 이내')).toBe(
    '임금채권보장법 시행령 제9조제1항제1호·제2호',
  );
  expect(label(pay, '근로자 명의의 개인형퇴직연금제도의 계정으로 이전한다')).toBe('퇴직급여법 제9조제3항');
  expect(label('근로자퇴직급여 보장법 제10조', '3년간 행사하지 아니하면 시효로')).toBe('퇴직급여법 제10조');
  expect(label('근로기준법 부칙 제20520호', '제60조제6항의 개정규정: 공포한 날')).toBe('근로기준법 부칙 제20520호 제1조제1호');
  expect(label('판례 2020다237117', '근로제공관계의 실질이')).toBe('대법원 2020다237117');
  expect(label('해석례 24-0211', '14일의 기간은 기간말일의 종료로 만료합니다')).toBe('법제처 해석례 24-0211');
});
