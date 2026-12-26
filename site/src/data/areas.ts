import type { Area } from '../lib/types.ts';

/** 첫 화면의 순서대로. name은 겪는 자리, law는 분야 이름. */
export const AREAS: { id: Area; name: string; law?: string }[] = [
  { id: 'labor', name: '일터', law: '노동법' },
  { id: 'housing', name: '셋집', law: '임대차법' },
  { id: 'consumer', name: '구매·환불', law: '소비자보호법' },
  { id: 'traffic', name: '교통사고' },
];
