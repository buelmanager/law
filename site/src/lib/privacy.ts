// 개인정보 꼴을 가린다. 답변 서버의 backend/law/privacy.py와 같은 규칙이고, 두 곳이 같은 자료
// (backend/tests/fixtures/privacy_cases.json)로 시험한다. 한쪽을 고치면 다른 쪽도 고친다.
// 이름, 주소, 차량 번호는 가리지 않는다.

const MASK = '(번호 가림)';

/** NFC, 보이지 않는 글자 없음, 전각 글자와 다른 나라 숫자는 반각으로 */
export function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/(?![0-9])\p{Nd}/gu, digit)
    .replace(/(?![\t-\r\x1c-\x1f\x85])[\p{C}\u115f\u1160\u3164\uffa0\u034f\ufe00-\ufe0f]/gu, '');
}

/** 숫자는 문자표에 0부터 9까지 이어져 있다 */
function digit(char: string): string {
  const code = char.codePointAt(0)!;
  let zero = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String((code - zero) % 10);
}

const LINES = 'ㅡ\u1173ー一'; // 글자로 세지만 줄처럼 보이는 것
const DASH = String.raw`\s?[\-‐-―−─━${LINES}]\s?`;
const SIGN = String.raw`(?:[^\p{L}\p{N}]|[${LINES}])`; // 공백과 기호
const S = `${SIGN}{1,3}`; // 번호를 나누는 것
const YEAR = String.raw`(?:19|20)\d\d`;
const ROUND = String.raw`[1-9]\d*00`; // 딱 떨어지는 금액

/** 번호처럼 보여도 두는 것. 같은 자리에서는 이것을 먼저 본다. */
const KEEP = [
  String.raw`(?:${YEAR}|\d\d)[-./]\s?(?:0?[1-9]|1[0-2])[-./]\s?(?:0?[1-9]|[12]\d|3[01])(?!\d|\s?[-/.]\s?\d{5})`, // 날짜
  String.raw`${YEAR}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)`, // 20260918
  String.raw`${YEAR}(?:${S}${YEAR})+(?!\d)`, // 2023-2024-2025
  String.raw`[1-9]\d{0,2}(?:,\d{3})+(?!\d|,\d)`, // 1,000,000
  String.raw`${ROUND}(?:${S}${ROUND})*(?!\d|\s?-\s?\d)`, // 3500-4000
  String.raw`\d+\s?원`,
  String.raw`\d{4}[가-힣]{1,3}\d+`, // 사건 번호
  String.raw`${YEAR}-\d{3,7}(?!\d|${DASH}\d|[\s.]\d{4})`, // 접수번호 2025-0012345
  String.raw`(?:1350|1372|132)(?![-.]?\d)`, // 공식 상담전화
  String.raw`\d{1,2}:\d\d`,
].join('|');
const HANGUL_DIGIT = '공영일이삼사오육륙칠팔구';
const HIDDEN = String.raw`[\dXx*●○•■#]`; // 스스로 가린 자리
const GROUP = String.raw`[\s\-‐-―−─━./_·~${LINES}]{1,3}`; // 계좌를 나누는 것
const PRIVATE = [
  String.raw`\d{6}(?:${S})?[1-8]${HIDDEN}{6}(?!\d)`, // 주민등록번호
  String.raw`\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])${DASH}[1-8]${HIDDEN}{0,6}(?!\d)`, // 900101-1
  String.raw`(?:(?:\+|00)?82(?:${S})?0?\d{1,2}|0\d{1,3})(?:${S})?\d{3,4}(?:${S})?\d{4}(?!\d)`, // 전화
  String.raw`\d{4}(?:${S}\d{4}){2}${S}\d{3,4}(?!\d)`, // 카드
  // 계좌: 10자리 이상, 다섯 자리 이상인 묶음이 있음
  String.raw`(?=(?:${GROUP}|\d){0,18}\d{5})(?=\d(?:(?:${GROUP})?\d){9})\d{2,6}(?:${GROUP}\d{2,9}){1,3}(?!\d)`,
  String.raw`\d{3}${GROUP}\d{4}${GROUP}\d{4}${GROUP}\d\d(?!\d)`, // 302-1234-5678-91
  String.raw`\d{10,}`,
  String.raw`\d{4}${DASH}\d{4}(?!\d)`, // 1234-5678
  String.raw`\d(?:${GROUP}\d(?!\d)){8,}`, // 한 자리씩 띄어 씀
].join('|');

const NUMBER = new RegExp(String.raw`(?<keep>${KEEP})|\+?(?:${PRIVATE})`, 'gu');
const LABELLED = /뒷자리\D{0,4}\d{4,7}/gu;
/** 한글이 섞인 번호: 공일공-1234-5678. 한글 숫자가 셋 이상 이어지고 모두 아홉 자리가 넘는 것만 */
const SPELLED = new RegExp(
  String.raw`(?=(?:\d|${SIGN}){0,12}(?:[${HANGUL_DIGIT}][\s\-]?){3})[\d${HANGUL_DIGIT}](?:${SIGN}{0,3}[\d${HANGUL_DIGIT}]){8,20}`,
  'gu',
);
const EMAIL =
  /(?:[A-Za-z0-9._%+\-]{1,64}|[가-힣]{1,10})\s{0,3}(?:@|\(at\)|골뱅이)\s{0,3}[A-Za-z0-9\-]{2,63}(?:\s?\.\s?[A-Za-z0-9\-]{2,63})*|[A-Za-z0-9._%+\-]{1,64}\s{0,3}@\s{0,3}[A-Za-z0-9\-]{1,63}(?:\s?\.\s?[A-Za-z]{2,63})+/gu;

/**
 * 앞 글자가 before이면 그 자리는 건너뛰고 다음 글자부터 다시 찾는다.
 * 파이썬 쪽의 (?<!…)와 같다. 옛 iPhone에서는 그 문법이 화면 코드 전체를 멈춘다.
 */
function mask(text: string, pattern: RegExp, skip: (before: string, match: string) => boolean): string {
  let out = '';
  let at = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (skip(text.charAt(match.index - 1), match[0])) {
      pattern.lastIndex = match.index + 1;
      continue;
    }
    out += text.slice(at, match.index) + (match.groups?.keep ?? MASK);
    at = pattern.lastIndex;
  }
  return out + text.slice(at);
}

/** 전화번호, 주민등록번호, 계좌·카드번호, 메일 주소 꼴을 "(번호 가림)"으로 바꾼다 */
export function maskPrivate(text: string): string {
  let out = normalize(text);
  out = mask(out, EMAIL, (before, match) => /[가-힣]/.test(before) && /^[가-힣]/.test(match));
  out = out.replace(LABELLED, MASK);
  out = mask(out, SPELLED, (before) => /[\d가-힣]/.test(before));
  return mask(out, NUMBER, (before) => /\d/.test(before));
}

export const hasPrivate = (text: string) => maskPrivate(text) !== normalize(text);
