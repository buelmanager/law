// laws.ts처럼 빌드할 때만 쓴다
import { citeName } from './cite-name.ts';
import { getSource } from './laws.ts';

/** 근거 단추의 이름 */
export function citeLabel(source: string, quotes: string[]): string {
  const { title, text } = getSource(source);
  if (source.startsWith('판례 ')) return title.replace('판례 ', '');
  if (source.startsWith('해석례 ')) return title;
  return citeName(source, text, quotes);
}
