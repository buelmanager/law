// 근거를 부르는 이름과 날짜. 브라우저에서도 쓴다: laws.ts와 달리 자료를 끌고 오지 않는다.
import { findQuote } from './quote.ts';

/** 국가법령정보센터가 쓰는 약칭. 원래 이름은 근거 보기의 제목에 나온다. */
const SHORT: Record<string, string> = {
  '근로자퇴직급여 보장법': '퇴직급여법',
  산업재해보상보험법: '산재보험법',
  '남녀고용평등과 일ㆍ가정 양립 지원에 관한 법률': '남녀고용평등법',
  '기간제 및 단시간근로자 보호 등에 관한 법률': '기간제법',
  주택임대차보호법: '주택임대차법',
  '상가건물 임대차보호법': '상가임대차법',
  '민간임대주택에 관한 특별법': '민간임대주택법',
  '전세사기피해자 지원 및 주거안정에 관한 특별법': '전세사기피해자법',
  '전자상거래 등에서의 소비자보호에 관한 법률': '전자상거래법',
  '방문판매 등에 관한 법률': '방문판매법',
  '할부거래에 관한 법률': '할부거래법',
  '약관의 규제에 관한 법률': '약관법',
  '체육시설의 설치ㆍ이용에 관한 법률': '체육시설법',
  '자동차손해배상 보장법': '자동차손배법',
  '교통사고처리 특례법': '교통사고처리법',
  '특정범죄 가중처벌 등에 관한 법률': '특정범죄가중법',
};

const shortLaw = (law: string): string => {
  const [, name, rest] = law.match(/^(.+?)( 시행령| 시행규칙)?$/)!;
  return (SHORT[name!] ?? name!) + (rest ?? '');
};

/** 줄 머리의 ①, 1., 가., 부칙의 제1조를 "제1항", "제1호", "가목", "제1조"로 */
function unit(line: string): string {
  const [, clause, article, item, sub] = line.match(/^ *(?:([①-⑳])|제(\d+(?:조의\d+)?)조?\(|(\d+(?:의\d+)?)\. |([가-하])\. )/) ?? [];
  if (clause) return `제${clause.charCodeAt(0) - 0x245f}항`;
  if (article) return ` 제${article.includes('조') ? article : `${article}조`}`;
  if (item) return `제${item.replace(/^(\d+)(의\d+)?$/, '$1호$2')}`;
  return sub ? `${sub}목` : '';
}

/** 구절이 있는 자리: "제1항제2호", "제1항 단서" */
function placeOf(text: string, start: number): string {
  const lines = text.slice(0, start + 1).split('\n');
  // 구절이 있는 줄에서 덜 들어간 줄로 거슬러 올라가며 목, 호, 항을 모은다
  let place = '';
  let indent = Infinity;
  for (const line of [...lines].reverse()) {
    const at = line.search(/\S|$/);
    if (at >= indent) continue;
    indent = at;
    place = unit(line) + place;
  }
  // 구절이 "다만, …" 문장 안에 있으면 단서다. 그 뒤에 이어지는 문장은 아니다.
  const last = lines.at(-1)!;
  const sentence = text.slice(start + 1 - last.length, start + 3);
  const proviso = !last.startsWith(' ') && /(^|[.\s])다만[,\s](?!.*다\. )/.test(sentence);
  return proviso ? `${place} 단서` : place;
}

/**
 * 조문의 이름. 한 조문의 여러 구절은 "퇴직급여법 제9조제1항·단서"처럼 묶고 같은 항은 한 번만 적는다.
 * 항이 없는 조문의 첫 문장은 부를 이름이 없어, 단서나 호와 함께 인용하면 "본문"이라고 적는다.
 */
export function citeName(id: string, text: string, quotes: string[]): string {
  const [, law, article] = id.match(/^(.+?) ((?:제\d|별표 |부칙 ).*)$/)!;
  const starts = quotes.flatMap((quote) => findQuote(text, quote)?.[0] ?? []).sort((a, b) => a - b);
  const found = [...new Set(starts.map((start) => placeOf(text, start)))];
  // 항이 있는 조문의 번호 없는 줄은 식이나 원문의 깨진 줄이고, 별표의 번호 없는 줄은 표의 칸이다
  const whole = found.length > 1 && !article!.startsWith('별표') && !/^[①-⑳]/m.test(text) ? ' 본문' : '';
  const places = found.map((place) => place || whole).filter(Boolean);
  const names = places.map((place, i) => {
    const clause = place.match(/^제\d+항/)?.[0];
    if (clause && places[i - 1]?.startsWith(clause)) return place.slice(clause.length).trim();
    return i === 0 ? place : place.trim();
  });
  return `${shortLaw(law!)} ${article}${names.join('·')}`;
}

/** 판례와 해석례는 전문이 아니라 요지만 싣는다 */
export function dateLabel(kind: string, date: string): string {
  if (kind === '조문') return `${date} 시행`;
  return `${date} ${kind === '판례' ? '선고' : '회신'}, 전문이 아닌 요지`;
}
