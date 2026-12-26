// 블로그 글의 본문을 소제목, 문단, 문장으로 나눈다. 본문에는 "## ", "- ", [[cite:n]]만 쓴다(tests/blog.test.ts).

export interface Sentence {
  text: string;
  /** 이 문장 뒤에 붙은 근거의 번호 */
  cites: number[];
}
export interface Section {
  /** 첫 소제목 앞의 글에는 없다 */
  title: string | undefined;
  /** 문단은 줄이 하나, 목록은 여럿이다 */
  blocks: { list: boolean; items: Sentence[][] }[];
}

export function parsePost(body: string): Section[] {
  const sections: Section[] = [];
  for (const block of body.trim().split(/\n{2,}/)) {
    if (block.startsWith('## ')) {
      sections.push({ title: block.slice(3), blocks: [] });
      continue;
    }
    if (sections.length === 0) sections.push({ title: undefined, blocks: [] });
    const list = block.startsWith('- ');
    const items = block.split('\n').map((line) => sentences(line.replace(/^- /, '')));
    sections.at(-1)!.blocks.push({ list, items });
  }
  return sections;
}

/** 따옴표 안의 마침표에서는 끊지 않는다 */
function sentences(line: string): Sentence[] {
  const parts = line.match(/(?:“[^”]*”|[^“])+?[.?!](?:\[\[cite:\d+\]\])*(?=\s|$)|\S.*$/g) ?? [];
  return parts.map((part) => ({
    text: part.replace(/\[\[cite:\d+\]\]/g, '').trim(),
    cites: [...part.matchAll(/\[\[cite:(\d+)\]\]/g)].map(([, index]) => Number(index)),
  }));
}
