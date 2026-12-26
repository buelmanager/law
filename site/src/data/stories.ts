import type { Story } from '../lib/types.ts';
import { GUIDES } from './guides.ts';
import { POSTS } from './posts.ts';
import list from './stories.json' with { type: 'json' };

export const STORIES: Story[] = list as Story[];

/** 함께 볼 사연: 같은 블로그 글이나 안내가 함께 든 것부터, 모자라면 같은 분야의 다음 사연으로 채운다 */
export function similarTo({ slug, area }: Story, count: number): Story[] {
  const together = [...POSTS.map(({ stories = [] }) => stories), ...GUIDES.map(({ related }) => related)].filter((slugs) => slugs.includes(slug)).flat();
  const same = STORIES.filter((story) => story.area === area);
  const at = same.findIndex((story) => story.slug === slug);
  const after = [...same.slice(at + 1), ...same.slice(0, at)];
  return [...new Set([...after.filter((story) => together.includes(story.slug)), ...after])].slice(0, count);
}
