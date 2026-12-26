import { GUIDES } from '../data/guides.ts';
import { MENU } from '../data/menu.ts';
import { POSTS } from '../data/posts.ts';
import { SITE } from '../data/site.ts';
import { STORIES } from '../data/stories.ts';

/** 검색 도구에 알릴 주소. 이동하는 옛 주소와 직접 질문을 끈 /ask는 넣지 않는다. */
export const GET = () => {
  const paths = [
    ...MENU.map(({ href }) => href),
    '/privacy',
    ...GUIDES.map(({ slug }) => `/guide/${slug}`),
    ...STORIES.map(({ slug }) => `/story/${slug}`),
    ...POSTS.map(({ slug }) => `/blog/${slug}`),
  ];
  const urls = paths.map((path) => `  <url><loc>${new URL(path, SITE.url).href}</loc></url>\n`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('')}</urlset>\n`);
};
