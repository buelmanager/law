// 답변 서버와 주고받는 약속. 꼴은 backend/law/answer.py의 AskResult와 backend/api/ask.py가 기준이다.
import { maskPrivate } from '../lib/privacy.ts';

const KINDS = ['answer', 'clarify', 'off_topic', 'out_of_area', 'not_found', 'limited'] as const;
const LISTS = ['conclusion', 'steps', 'notes', 'sources', 'options'] as const;
/** 서버가 받는 글자 수. 앞 대화는 질문과 답이 저마다 1,000자다. */
export const MAX_QUESTION = 500;
const MAX_PAST = 1000;
const MAX_TURNS = 2;

export interface Sentence {
  text: string;
  cites: { source_id: string; quote: string }[];
}
export interface AskSource {
  id: string;
  kind: '조문' | '판례' | '해석례';
  title: string;
  text: string;
  date: string;
  url: string;
  /** 인용한 항의 예외 문장. 확인하는 AI가 이것과 scope가 화면에 늘 보인다고 보고 판정하므로 숨기거나 접지 않는다. */
  proviso?: string;
  /** 이 규정이 적용되지 않는 곳. 예: "상시 근로자 4명 이하인 사업장에는 …" */
  scope?: string;
  /** 자세한 내용을 대통령령 등에 맡긴 항을 인용했나 */
  delegated: boolean;
}
export interface AskResult {
  kind: (typeof KINDS)[number];
  conclusion: Sentence[];
  steps: Sentence[];
  notes: Sentence[];
  sources: AskSource[];
  options: string[];
}
export interface AskRequest {
  question: string;
  history: { question: string; answer: string }[];
  /** 관련 없다고 거른 질문을 그래도 묻기 */
  force: boolean;
}
export interface AskError {
  kind: 'error';
  /** 횟수를 넘었을 때 기다릴 초 */
  retryAfter?: number;
}
/** 화면에 쌓인 대화 하나 */
export interface Talk {
  question: string;
  result: AskResult;
}

/** 이모지를 쪼개지 않고 자른다 */
const cut = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

/** 가리고 길이를 맞춘다. 서버로 나가는 글은 모두 이 길을 지난다. */
export async function askServer({ question, history, force }: AskRequest, { signal }: { signal: AbortSignal }): Promise<AskResult | AskError> {
  const body: AskRequest = {
    question: cut(maskPrivate(question), MAX_QUESTION),
    history: history.slice(-MAX_TURNS).map((turn) => ({
      question: cut(maskPrivate(turn.question), MAX_PAST),
      answer: cut(maskPrivate(turn.answer), MAX_PAST),
    })),
    force,
  };
  try {
    const response = await fetch(`${import.meta.env.PUBLIC_API_URL ?? ''}/api/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (response.status === 429) {
      // 머리말은 주소가 다른 화면에서 읽히지 않아 서버가 본문에도 적어 준다
      const { retry_after } = await response.json().catch(() => ({}));
      const retryAfter = Number(retry_after ?? response.headers.get('retry-after'));
      return retryAfter > 0 ? { kind: 'error', retryAfter } : { kind: 'error' };
    }
    const result = await response.json();
    if (response.ok && KINDS.includes(result.kind) && LISTS.every((name) => Array.isArray(result[name]))) return result;
  } catch {
    // 끊긴 연결, 그만둔 요청, 서버가 깨어나는 동안의 HTML
  }
  return { kind: 'error' };
}

export const sentences = ({ conclusion, steps, notes }: AskResult): Sentence[] => [...conclusion, ...steps, ...notes];

/** 이어 물을 때 함께 보낼 앞 대화. 답하지 못한 질문은 다음 질문을 흐리므로 뺀다. */
export function toHistory(talk: Talk[]): AskRequest['history'] {
  return talk
    .filter(({ result }) => result.kind === 'answer' || result.kind === 'clarify')
    .slice(-MAX_TURNS)
    .map(({ question, result }) => ({
      question,
      answer:
        result.kind === 'clarify'
          ? `되물음: ${result.options.join(', ')} 가운데 무엇인가요?`
          : sentences(result)
              .map(({ text }) => text)
              .join(' '),
    }));
}
