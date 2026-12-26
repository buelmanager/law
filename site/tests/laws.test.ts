import { describe, expect, test } from 'vitest';
import corpus from '../../corpus/articles.json' with { type: 'json' };
import meta from '../../corpus/meta.json' with { type: 'json' };
import { SITE } from '../src/data/site.ts';
import { citeName } from '../src/lib/cite-name.ts';
import { assertQuote, getArticle, getSource, hasQuote } from '../src/lib/laws.ts';

const SEVERANCE = '근로자퇴직급여 보장법 제9조';

describe('getArticle', () => {
  test('조문을 id로 찾는다', () => {
    const article = getArticle(SEVERANCE);
    expect(article.text).toContain('14일 이내');
    expect(article).toMatchObject({ id: SEVERANCE, law: '근로자퇴직급여 보장법', article: '제9조', title: '퇴직금의 지급 등' });
    expect(article.enforce).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(article.url).toMatch(/^https:\/\/www\.law\.go\.kr\//);
  });

  test('별표도 같은 방식으로 찾는다', () => {
    expect(getArticle('근로기준법 시행령 별표 1').article).toBe('별표 1');
  });

  test('없는 id는 던진다', () => {
    expect(() => getArticle('근로기준법 제9999조')).toThrow('근로기준법 제9999조');
  });

  test('삭제된 조문은 없는 것으로 본다', () => {
    const deleted = corpus.find((item) => item.deleted)!;
    expect(() => getArticle(deleted.id)).toThrow(deleted.id);
  });
});

describe('assertQuote', () => {
  const quote = '그 지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다';

  test('본문에 있는 구절은 지나간다', () => {
    expect(() => assertQuote({ source: SEVERANCE, quote })).not.toThrow();
  });

  test('공백 차이는 무시한다', () => {
    expect(() => assertQuote({ source: SEVERANCE, quote: ` ${quote.replaceAll(' ', '\n')}` })).not.toThrow();
  });

  test('한 글자라도 다르면 던진다', () => {
    expect(() => assertQuote({ source: SEVERANCE, quote: quote.replace('14일', '15일') })).toThrow(SEVERANCE);
  });

  test('공백을 뺀 글자가 10자 미만이면 본문에 있어도 던진다', () => {
    expect(() => assertQuote({ source: SEVERANCE, quote: '14일 이내에 퇴직금' })).toThrow('10자');
    expect(() => assertQuote({ source: SEVERANCE, quote: '14일 이내에 퇴직금을' })).not.toThrow();
    expect(() => assertQuote({ source: SEVERANCE, quote: '14일           이내에' })).toThrow('10자');
  });

  test('숫자의 앞자리나 뒷자리를 자른 인용은 던진다', () => {
    expect(() => assertQuote({ source: SEVERANCE, quote: '4일 이내에 퇴직금을 지급하여야 한다' })).toThrow('본문에 없는');
    expect(() => assertQuote({ source: SEVERANCE, quote: '그 지급사유가 발생한 날부터 1' })).toThrow('본문에 없는');
    expect(() => assertQuote({ source: SEVERANCE, quote: '14일 이내에 퇴직금을 지급하여야 한다' })).not.toThrow();
    expect(() => assertQuote({ source: SEVERANCE, quote: '그 지급사유가 발생한 날부터 14' })).not.toThrow();
  });

  test('앞의 자리가 숫자 가운데여도 뒤에 온전한 자리가 있으면 지나간다', () => {
    const text = '110일 이내에 신청한 사람과 10일 이내에 신청한 사람';
    expect(hasQuote(text, '10일 이내에 신청한 사람')).toBe(true);
    expect(hasQuote(text, '0일 이내에 신청한 사람')).toBe(false);
    expect(hasQuote('벌금은 1,000만원 이하로 한다', '000만원 이하로 한다')).toBe(false);
    expect(hasQuote('벌금은 1,000만원 이하로 한다', '벌금은 1')).toBe(false);
    expect(hasQuote('다음 각 호 1\n2. 신청한 사람', '2. 신청한 사람')).toBe(true);
  });

  test('금액의 수 단위를 자른 인용은 던진다', () => {
    const fine = { source: '최저임금법 제28조', quote: '2천만원 이하의 벌금에 처한다' };
    expect(() => assertQuote(fine)).not.toThrow();
    expect(() => assertQuote({ ...fine, quote: '천만원 이하의 벌금에 처한다' })).toThrow('본문에 없는');
    expect(() => assertQuote({ ...fine, quote: '만원 이하의 벌금에 처한다' })).toThrow('본문에 없는');
  });

  test.each([
    ['벌금은 1,000만원 이하로 한다', ',000만원 이하로 한다'],
    ['벌금은 1억5천만원 이하로 한다', '5천만원 이하로 한다'],
    ['벌금은 1억 5천만원 이하로 한다', '5천만원 이하로 한다'],
    ['벌금은 천만원 이하로 한다', '만원 이하로 한다'],
    ['벌금은 3천만원 이하로 한다', '벌금은 3'],
    ['벌금은 2천만원 이하로 한다', '벌금은 2천'],
    ['벌금은 1억 5천만원 이하로 한다', '벌금은 1억'],
  ])('%s에서 "%s"는 자른 것이다', (text, quote) => expect(hasQuote(text, quote)).toBe(false));

  test.each([
    ['벌금은 1억 5천만원 이하로 한다', '1억 5천만원 이하로 한다'],
    ['벌금은 2천만원 이하로 한다', '벌금은 2천만'],
    ['제1항 각 호 1\n만 19세 미만인 사람', '만 19세 미만인 사람'],
    ['그러하다. 다만, 만일 계약이 만료되면', '만일 계약이 만료되면'],
    ['계약이 만료되면 천재지변으로 본다', '만료되면 천재지변으로'],
  ])('%s에서 "%s"는 온전하다', (text, quote) => expect(hasQuote(text, quote)).toBe(true));

  test('다른 조문의 구절, 가운뎃점 차이, 빈 글자는 던진다', () => {
    expect(() => assertQuote({ source: '근로기준법 제2조', quote })).toThrow('본문에 없는');
    const dotted = corpus.find(({ deleted, text }) => !deleted && /[가-힣]{5}ㆍ[가-힣]{5}/.test(text))!;
    const phrase = /[가-힣]{5}ㆍ[가-힣]{5}/.exec(dotted.text)![0];
    expect(() => assertQuote({ source: dotted.id, quote: phrase })).not.toThrow();
    expect(() => assertQuote({ source: dotted.id, quote: phrase.replace('ㆍ', '·') })).toThrow('본문에 없는');
    expect(() => assertQuote({ source: SEVERANCE, quote: '' })).toThrow('10자');
    expect(() => assertQuote({ source: SEVERANCE, quote: ' \n ' })).toThrow('10자');
  });

  test('없는 조문을 가리키면 던진다', () => {
    expect(() => assertQuote({ source: '근로기준법 제9999조', quote })).toThrow('근로기준법 제9999조');
  });
});

describe('판례와 해석례', () => {
  test('요지와 날짜를 준다', () => {
    expect(getSource('판례 2020다237117')).toMatchObject({ title: '대법원 판례 2020다237117', date: '2022-04-14 선고, 전문이 아닌 요지' });
    expect(getSource('해석례 24-0211')).toMatchObject({ title: '법제처 해석례 24-0211', date: '2024-06-14 회신, 전문이 아닌 요지' });
    expect(getSource('해석례 24-0211').text).toContain('[회답]');
    expect(getSource(SEVERANCE)).toMatchObject({ title: `${SEVERANCE}(퇴직금의 지급 등)`, date: '2026-09-18 시행' });
  });

  test('구절을 조문과 같은 규칙으로 대조한다', () => {
    const cite = { source: '해석례 24-0211', quote: '14일의 기간은 기간말일의 종료로 만료합니다' };
    expect(() => assertQuote(cite)).not.toThrow();
    expect(() => assertQuote({ ...cite, quote: cite.quote.slice(1) })).toThrow('본문에 없는');
    expect(() => assertQuote({ ...cite, quote: '기간말일의' })).toThrow('10자');
    expect(() => assertQuote({ ...cite, source: '판례 2025다214123' })).toThrow('판례 2025다214123');
  });
});

test('SITE는 법령 기준일을 corpus/meta.json에서 읽는다', () => {
  expect(SITE).toMatchObject({ name: 'LawBot', url: 'https://lawbot-public.vercel.app', lawDate: meta.law_date });
});

describe('citeName', () => {
  test('부칙도 짧은 법 이름으로 부르고, 여러 조를 빈칸 없이 묶는다', () => {
    const text = '제1조(시행일) 이 법은 공포한 날부터 시행한다.\n제2조(유효기간) 이 법은 시행 후 2년간 효력을 가진다.\n제4조(적용례) 이 법 시행 전의 임차인에게도 적용한다.';
    const id = '전세사기피해자 지원 및 주거안정에 관한 특별법 부칙 제19425호';
    expect(citeName(id, text, [])).toBe('전세사기피해자법 부칙 제19425호');
    expect(citeName(id, text, ['시행 후 2년간 효력을 가진다', '시행 전의 임차인에게도 적용한다'])).toBe(
      '전세사기피해자법 부칙 제19425호 제2조·제4조',
    );
  });

  describe('항이 없는 조문', () => {
    const id = '방문판매 등에 관한 법률 제31조';
    const text = '계약자는 언제든지 해지할 수 있다. 다만, 다른 법률이 정하면 그러하지 아니하다.\n  1. 첫째 경우\n  2. 둘째 경우';
    const main = '언제든지 해지할 수 있다';

    test.each([
      ['본문만이면 조까지만 적는다', [main], '방문판매법 제31조'],
      ['단서만', ['다른 법률이 정하면'], '방문판매법 제31조 단서'],
      ['본문과 단서', ['다른 법률이 정하면', main], '방문판매법 제31조 본문·단서'],
      ['본문과 호', [main, '둘째 경우'], '방문판매법 제31조 본문·제2호'],
      ['본문, 단서, 호', [main, '다른 법률이 정하면', '첫째 경우'], '방문판매법 제31조 본문·단서·제1호'],
    ])('%s', (_, quotes, name) => {
      expect(citeName(id, text, quotes)).toBe(name);
    });

    test('항이 있는 조문의 번호 없는 줄과 별표의 칸은 본문이라고 적지 않는다', () => {
      expect(citeName('민법 제1조', '① 앞의 말이다.\n번호 없는 줄\n② 뒤의 말이다.', ['번호 없는 줄', '뒤의 말'])).toBe('민법 제1조제2항');
      expect(citeName('민법 시행령 별표 1', '구분\n1. 첫째 칸', ['구분', '첫째 칸'])).toBe('민법 시행령 별표 1제1호');
    });

    test('항이 있으면 본문이라고 적지 않는다', () => {
      expect(citeName('민법 제1조', '① 앞의 말이다. 다만, 뒤의 말이다.', ['앞의 말', '뒤의 말'])).toBe('민법 제1조제1항·단서');
    });
  });

  test('별표와 조문은 그대로다', () => {
    expect(citeName('근로기준법 시행령 별표 1', '표', [])).toBe('근로기준법 시행령 별표 1');
    expect(citeName('민법 제635조', '① 가\n② 나', [])).toBe('민법 제635조');
  });
});
