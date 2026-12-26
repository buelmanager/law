const ask: unknown = import.meta.env.PUBLIC_ASK;
/** 직접 질문은 PUBLIC_ASK에 on이나 beta라고 분명히 적은 빌드에만 있다. 빠뜨리거나 잘못 적으면 꺼진다. */
export const ASK_ON = ask === 'on' || ask === 'beta';
/** 켠 뒤 처음 몇 주 동안 "시험 중"이라고 알린다 */
export const ASK_BETA = ask === 'beta';

/** 머리와 바닥글의 길 */
export const MENU = [
  { href: '/', label: '상황 고르기' },
  ...(ASK_ON ? [{ href: '/ask', label: '직접 질문' }] : []),
  { href: '/story', label: '법률 사연' },
  { href: '/blog', label: '블로그' },
  { href: '/contact', label: '문의' },
];
