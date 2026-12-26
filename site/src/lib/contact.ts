// 문의 화면, 화면의 스크립트, 문의를 받는 함수(api/contact.ts)가 함께 쓰는 약속
import { normalize } from './privacy.ts';

export const CONTACT_TYPES = {
  usage: '사용 문의',
  trouble: '불편 문의',
  wrong_answer: '틀린 내용 알리기',
} as const;
export type ContactType = keyof typeof CONTACT_TYPES;

/** 글자 수 */
export const LIMITS = { minMessage: 5, message: 2000, reply: 100, page: 100, question: 500, answer: 5000 } as const;

export interface QA {
  question: string;
  answer: string;
}

/**
 * 답변 화면이 오류 신고를 열 때 넘기는 모양:
 *   openWith('/contact', { report: { question, answer } } satisfies ReportState)
 */
export interface ReportState {
  report: QA;
}

export interface ContactRequest {
  type: ContactType;
  message: string;
  reply?: string;
  /** 보던 화면의 경로. 물음표와 # 뒤는 넣지 않는다. */
  page?: string;
  /** 답변 오류 신고에서 이용자가 동의했을 때만 */
  qa?: QA;
  /** 사람에게 보이지 않는 칸. 자동으로 글을 뿌리는 프로그램만 채운다. */
  website: string;
}

/** 보내지 못한 까닭. 스크립트가 없으면 함수가 /contact#failed처럼 돌려보내고 화면이 이 글을 보여 준다. */
export const PROBLEMS = {
  invalid: `내용을 ${LIMITS.minMessage}자 이상 ${LIMITS.message.toLocaleString('ko')}자 이하로 적어 주세요.`,
  busy: '짧은 시간에 여러 번 보냈습니다. 1분 뒤에 다시 보내 주세요.',
  failed: '지금은 보내지 못했습니다. 잠시 뒤에 다시 보내 주세요.',
} as const;
export type Problem = keyof typeof PROBLEMS;

/** 보이는 글자가 모자라나 */
export const isTooShort = (message: string) => normalize(message).trim().length < LIMITS.minMessage;

/** 우리 화면의 경로 모양이면 그대로, 아니면 undefined */
export function pagePath(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= LIMITS.page && /^\/(?!\/)[a-z\d/-]*$/.test(value) ? value : undefined;
}
