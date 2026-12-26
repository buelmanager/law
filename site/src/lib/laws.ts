// 조문과 판례 전체를 읽으므로 빌드할 때만 쓴다. 브라우저 코드에서 부르면 몇 MB가 함께 실린다.
import corpus from '../../../corpus/articles.json' with { type: 'json' };
import caseList from '../../../corpus/cases.json' with { type: 'json' };
import { dateLabel } from './cite-name.ts';
import { findQuote, squeeze } from './quote.ts';
import type { Article, Cite, Source } from './types.ts';

const MIN_QUOTE = 10;

const articles = new Map<string, Article>(corpus.filter(({ deleted }) => !deleted).map((item) => [item.id, item]));
const cases = new Map(caseList.map((item) => [item.id, item]));

/** 없거나 삭제된 조문이면 던져서 빌드를 멈춘다 */
export function getArticle(id: string): Article {
  const article = articles.get(id);
  if (!article) throw new Error(`근거가 없다: ${id}`);
  return article;
}

/** 조문은 본문을, "판례 …"와 "해석례 …"는 요지를 준다. 없는 id면 던진다. */
export function getSource(id: string): Source {
  const item = cases.get(id);
  if (item) {
    return { title: `${item.court} ${id}`, text: item.gist, date: dateLabel(item.kind, item.date), url: item.url };
  }
  const { law, article, title, text, enforce, url } = getArticle(id);
  return { title: `${law} ${article}(${title})`, text, date: dateLabel('조문', enforce), url };
}

/** 구절이 본문에 그대로 있는지 본다. 공백은 무시하고, 수를 자른 자리는 세지 않는다. */
export const hasQuote = (text: string, quote: string): boolean => findQuote(text, quote) !== undefined;

/** 본문에 없거나 너무 짧은 인용이면 던져서 빌드를 멈춘다 */
export function assertQuote({ source, quote }: Cite): void {
  const { text } = getSource(source);
  if (squeeze(quote).length < MIN_QUOTE) throw new Error(`인용이 공백을 빼고 ${MIN_QUOTE}자보다 짧다: ${source} "${quote}"`);
  if (!hasQuote(text, quote)) throw new Error(`본문에 없는 인용이다: ${source} "${quote}"`);
}
