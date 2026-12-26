/** 물어볼 수 있는 공식 기관. 키가 전화번호다. */
export const OFFICES = {
  '1350': { name: '고용노동부 고객상담센터', about: '임금, 퇴직금, 해고, 직장 내 괴롭힘' },
  '132': { name: '대한법률구조공단', about: '무료 법률 상담' },
  '1372': { name: '소비자상담센터', about: '환불, 하자, 계약 취소' },
} as const;
export type Tel = keyof typeof OFFICES;
