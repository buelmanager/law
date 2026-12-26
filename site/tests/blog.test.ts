import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import stories from '../src/data/stories.json' with { type: 'json' };
import { assertQuote } from '../src/lib/laws.ts';
import type { Area, Cite } from '../src/lib/types.ts';
import { DATE, expectPlain, missing } from './prose.ts';

interface Post {
  title: string;
  slug: string;
  area: Area;
  description: string;
  guide?: string;
  stories?: string[];
  cites: (Cite & { label: string })[];
  body: string;
}

const DIR = path.join(import.meta.dirname, '../src/content/blog');
const GUIDES = path.join(import.meta.dirname, '../src/content/guides');
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((file) => file.endsWith('.md')) : [];

/** 머리말은 한 줄에 값 하나다. 값은 JSON으로 적는다(JSON은 YAML이기도 하다). */
function read(file: string): Post {
  const [, head, body] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(fs.readFileSync(path.join(DIR, file), 'utf8'))!;
  const post: Record<string, unknown> = { body, cites: [] };
  for (const line of head!.split('\n')) {
    const cite = /^ {2}- (\{.+\})$/.exec(line);
    if (cite) (post.cites as unknown[]).push(JSON.parse(cite[1]!));
    else if (line !== 'cites:') {
      const [, key, value] = /^(\w+): (.+)$/.exec(line)!;
      post[key!] = JSON.parse(value!);
    }
  }
  return post as unknown as Post;
}
const posts = files.map(read);

const MARK = /\[\[cite:(\d+)\]\]/g;
const strip = (text: string) => text.replace(MARK, '');
/** 문장과 그 뒤에 붙은 근거 표시. 따옴표 안의 마침표에서는 끊지 않는다. */
const sentences = (body: string) =>
  body
    .split('\n')
    .filter((line) => !line.startsWith('## '))
    .flatMap((line) => line.replace(/“[^”]*”/g, (quote) => quote.replaceAll('. ', '.\0')).match(/.+?[.?!](\[\[cite:\d+\]\])*(?=\s|$)|.+$/g) ?? [])
    .map((text) => text.replaceAll('\0', ' ').trim());

test('글이 17개이고 분야는 원본과 같다', () => {
  expect(posts).toHaveLength(17);
  const count = (area: Area) => posts.filter((post) => post.area === area).length;
  expect([count('labor'), count('housing'), count('consumer'), count('traffic')]).toEqual([5, 4, 4, 4]);
  expect(new Set(posts.map(({ slug }) => slug)).size).toBe(17);
  expect(new Set(posts.map(({ title }) => title)).size).toBe(17);
});

test('계약갱신 글에 기간과 합의 증액의 예외가 있다', () => {
  const { body, cites } = posts.find(({ title }) => title.includes('계약갱신'))!;
  expect(body).toContain('6개월 전부터 2개월 전까지');
  expect(body).not.toContain('1개월 전');
  expect(cites.map(({ source }) => source)).toContain('판례 93다30532');
});

test('날짜가 박힌 말은 모두 고친 기록의 표에 있다', () => {
  const record = fs.readFileSync(path.join(import.meta.dirname, '../docs/blog-corrections.md'), 'utf8').split('## 날짜가 박힌 말')[1]!.split('\n## ')[0]!;
  const rows = [...record.matchAll(/^\| (\d{4}년 \d+월 \d+일) \| ([^|]+) \|/gm)];
  const listed = rows.flatMap(([, date, slugs]) => slugs!.split(', ').map((slug) => `${date} ${slug}`));
  const used = posts.flatMap(({ slug, title, description, body }) => ([title, description, strip(body)].join('\n').match(DATE) ?? []).map((date) => `${date} ${slug}`));
  expect([...new Set(used)].sort()).toEqual(listed.sort());
});

describe.each(posts.map((post, index) => [files[index]!, post] as const))('%s', (file, post) => {
  test('머리말이 맞다', () => {
    expect(file).toBe(`${post.slug}.md`);
    expect(post.slug).toMatch(/^[a-z]+(-[a-z]+)+$/);
    expect(post.description.length).toBeGreaterThan(20);
    expect(post.description.length).toBeLessThanOrEqual(120);
    if (post.guide) {
      const guide = JSON.parse(fs.readFileSync(path.join(GUIDES, `${post.guide}.json`), 'utf8')) as { area: Area };
      expect(guide.area).toBe(post.area);
    }
    expect(post.stories?.length ?? 0).toBeLessThanOrEqual(3);
    for (const slug of post.stories ?? []) expect(stories.find((story) => story.slug === slug)?.area, slug).toBe(post.area);
    const known = ['title', 'slug', 'area', 'description', 'guide', 'stories', 'cites', 'body'];
    expect(Object.keys(post).filter((key) => !known.includes(key))).toEqual([]);
  });

  test('인용이 모두 근거에 있고 본문의 순번과 짝이 맞는다', () => {
    expect(post.cites.length).toBeGreaterThan(0);
    for (const cite of post.cites) {
      expect(() => assertQuote(cite)).not.toThrow();
      expect(cite.label.trim()).not.toBe('');
    }
    const used = [...new Set([...post.body.matchAll(MARK)].map(([, index]) => Number(index)))];
    expect(used).toEqual(post.cites.map((_, index) => index));
    expect(strip(post.body)).not.toContain('[[');
  });

  test('첫 문단에 근거가 있고, 소제목은 ##만 쓰고, 링크·HTML·표가 없다', () => {
    expect(post.body.trim().split('\n\n')[0]).toMatch(/\[\[cite:/);
    expect(post.body.match(/^#(?!# \S)|^###/gm)).toBeNull();
    expect(strip(post.body).match(/\]\(|https?:|<|\||\*\*|\[/g)).toBeNull();
  });

  test('숫자가 있는 문장에 근거가 있고 그 숫자가 근거에 있다', () => {
    const all = post.cites.map(({ source }) => source);
    const headings = post.body.split('\n').filter((line) => line.startsWith('## '));
    expect([
      ...[post.title, post.description, ...headings].flatMap((text) => missing(text, all)),
      ...sentences(post.body).flatMap((text) => missing(strip(text), [...text.matchAll(MARK)].map(([, index]) => post.cites[Number(index)]!.source))),
    ]).toEqual([]);
  });

  // 1,200자가 목표다. 기한과 예외를 빼지 않으려고 넘기는 글만 1,500자까지 둔다.
  test('길이가 600~1,500자다', () => {
    const { length } = strip(post.body).replace(/^## /gm, '').trim();
    expect(length).toBeGreaterThanOrEqual(600);
    expect(length).toBeLessThanOrEqual(1500);
  });

  test('쓰지 않기로 한 말이 없다', () => {
    expectPlain([post.title, post.description, strip(post.body)].join('\n'));
  });
});
