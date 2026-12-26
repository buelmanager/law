import type { MarkdownInstance } from 'astro';
import type { Area, Cite } from '../lib/types.ts';

export interface Post {
  slug: string;
  area: Area;
  title: string;
  description: string;
  guide?: string;
  stories?: string[];
  cites: Cite[];
  /** [[cite:n]]이 든 본문 */
  body: string;
}

const files = import.meta.glob<MarkdownInstance<Omit<Post, 'body'>>>('../content/blog/*.md', { eager: true });
export const POSTS: Post[] = Object.values(files).map(({ frontmatter, rawContent }) => ({ ...frontmatter, body: rawContent() }));
