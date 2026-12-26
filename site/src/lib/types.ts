export type Area = 'labor' | 'housing' | 'consumer' | 'traffic';

export interface Article {
  id: string;
  law: string;
  article: string;
  title: string;
  text: string;
  enforce: string;
  url: string;
}

/** 조문 보기에 띄우는 근거 하나 */
export interface Source {
  title: string;
  text: string;
  /** 화면에 그대로 보일 말. 예: "2026-09-18 시행" */
  date: string;
  url: string;
}

/** source는 조문·판례·해석례 id, quote는 그 본문이나 요지에 그대로 있는 구절 */
export interface Cite {
  source: string;
  quote: string;
}

export interface Story {
  slug: string;
  area: Area;
  title: string;
  excerpt: string;
  body: string;
  guide?: string;
  /** 맞는 안내가 없을 때, 사연이 묻는 것에 답하는 블로그 글의 slug */
  blog?: string;
  /** 질문한 사람이 잘못 알고 있는 것을 사연 바로 아래에서 바로잡는 글 */
  note?: { text: string; cites: Cite[] };
}
