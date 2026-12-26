import type { Area, Cite } from './types.ts';

export interface P {
  text: string;
  cites: Cite[];
}

export interface Q {
  id: string;
  text: string;
  why?: string;
  /** 마지막 보기는 "모르겠어요" */
  options: { value: string; label: string; hint?: string }[];
}

export interface Result {
  /** 질문 id → 이 결과에 맞는 답들. 적지 않은 질문은 무엇을 골라도 맞는다. */
  when: Record<string, string[]>;
  conclusion: P[];
  /** body는 꼭 볼 핵심, more는 펼쳐 보는 자세한 내용 */
  steps: { title: string; body: P[]; more?: P[] }[];
  deadlines: { at: string; body: P[] }[];
  help: ('1350' | '132' | '1372')[];
}

export interface Guide {
  slug: string;
  area: Area;
  title: string;
  lead?: string;
  questions: Q[];
  results: Result[];
  /** 사연·블로그 slug */
  related: string[];
}

/** 모든 질문의 답에 맞는 결과. 답이 빠졌거나 없는 보기이거나, 맞는 결과가 하나가 아니면 던진다. */
export function pickResult(guide: Guide, answers: Record<string, string>): Result {
  for (const { id, options } of guide.questions)
    if (!options.some(({ value }) => value === answers[id])) throw new Error(`${guide.slug}: 없는 답이다 ${id}=${answers[id]}`);
  const found = guide.results.filter(({ when }) => Object.entries(when).every(([id, values]) => values.includes(answers[id]!)));
  if (found.length !== 1) throw new Error(`${guide.slug}: 맞는 결과가 ${found.length}개다 ${JSON.stringify(answers)}`);
  return found[0]!;
}

/** 지금까지의 답과 어긋나지 않는 결과. 아직 묻지 않은 질문은 따지지 않는다. */
export const openResults = <T extends Pick<Result, 'when'>>(results: T[], answers: Record<string, string>): T[] =>
  results.filter(({ when }) =>
    Object.entries(when).every(([id, values]) => answers[id] === undefined || values.includes(answers[id])),
  );

/** 다음에 물을 질문. 무엇을 골라도 남는 결과가 같은 질문은 건너뛴다. 없으면 결과를 보일 차례다. */
export function nextQuestion<T extends { id: string; options: { value: string }[] }>(
  { questions, results }: { questions: T[]; results: Pick<Result, 'when'>[] },
  answers: Record<string, string>,
): T | undefined {
  return questions.find(({ id, options }) => {
    if (answers[id] !== undefined) return false;
    const left = options.map(({ value }) => openResults(results, { ...answers, [id]: value }));
    return left.some((found) => found.length !== left[0]!.length || found.some((result, i) => result !== left[0]![i]));
  });
}
