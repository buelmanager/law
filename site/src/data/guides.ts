import type { Guide } from '../lib/guide.ts';

/** 첫 화면에 먼저 보일 상황. 사용자가 고른 시안 B의 아홉 개다. 나머지는 "더 보기"로 편다. */
const LEAD = [
  'severance-pay-unpaid',
  'wages-unpaid',
  'told-not-to-come',
  'deposit-not-returned',
  'boiler-broken',
  'gym-refund',
  'online-clothes-refund',
  'hit-and-run',
  'insurance-not-filed',
];
export const isLead = ({ slug }: Guide) => LEAD.includes(slug);
const order = (guide: Guide) => (isLead(guide) ? LEAD.indexOf(guide.slug) : LEAD.length);

const files = import.meta.glob<Guide>('../content/guides/*.json', { eager: true, import: 'default' });
export const GUIDES = Object.values(files).sort((a, b) => order(a) - order(b));

/** 없는 안내면 던져서 빌드를 멈춘다 */
export function findGuide(slug: string): Guide {
  const guide = GUIDES.find((item) => item.slug === slug);
  if (!guide) throw new Error(`없는 안내다: ${slug}`);
  return guide;
}
