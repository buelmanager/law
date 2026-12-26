import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import stories from '../src/data/stories.json' with { type: 'json' };
import { assertQuote } from '../src/lib/laws.ts';
import type { Story } from '../src/lib/types.ts';
import { expectPlain, missing } from './prose.ts';

test('사연은 80개이고 분야마다 20개다', () => {
  expect(stories).toHaveLength(80);
  for (const area of ['labor', 'housing', 'consumer', 'traffic']) {
    expect(stories.filter((story) => story.area === area)).toHaveLength(20);
  }
});

test('slug는 겹치지 않고 영문 소문자와 -만 쓴다', () => {
  expect(new Set(stories.map(({ slug }) => slug)).size).toBe(80);
  for (const { slug } of stories) expect(slug).toMatch(/^[a-z]+(-[a-z]+)+$/);
});

test('정해진 칸만 있다(작성자와 날짜를 싣지 않는다)', () => {
  for (const story of stories) expect(Object.keys(story).filter((key) => !['guide', 'blog', 'note'].includes(key))).toEqual(['slug', 'area', 'title', 'excerpt', 'body']);
});

test('빈 칸, 이메일, 가린 이름, "실제 사연"이 없다', () => {
  for (const story of stories) {
    for (const text of [story.title, story.excerpt, story.body]) {
      expect(text.trim()).not.toBe('');
      expect(text).not.toMatch(/@|\*\*|○○|실제\s*사연/);
    }
  }
});

test('guide는 같은 분야의 있는 안내다', () => {
  const guides = path.join(import.meta.dirname, '../src/content/guides');
  const linked = (stories as Story[]).filter(({ guide }) => guide);
  expect(linked.length).toBeGreaterThan(0);
  for (const { slug, area, guide } of linked) {
    expect((JSON.parse(fs.readFileSync(path.join(guides, `${guide}.json`), 'utf8')) as Story).area, slug).toBe(area);
  }
});

test('blog는 안내가 없는 사연에만 있고, 같은 분야의 있는 글이다', () => {
  const linked = (stories as Story[]).filter(({ blog }) => blog);
  expect(linked.length).toBeGreaterThan(0);
  for (const { slug, area, guide, blog } of linked) {
    expect(guide, slug).toBeUndefined();
    expect(fs.readFileSync(path.join(import.meta.dirname, `../src/content/blog/${blog}.md`), 'utf8'), slug).toContain(`\narea: "${area}"\n`);
  }
});

test('묻는 것에 답이 있는 안내로 이어진다', () => {
  const guideOf = (slug: string) => (stories as Story[]).find((story) => story.slug === slug)!.guide;
  expect(guideOf('moving-out-after-implied-renewal')).toBe('deposit-not-returned');
  expect(guideOf('unemployment-benefits-after-dismissal')).toBe('told-not-to-come');
});

test('적어 둔 말만 옛 글과 다르다', () => {
  const root = path.join(import.meta.dirname, '../..');
  const old = vm.runInNewContext(`${fs.readFileSync(path.join(root, 'web/story/stories-data.js'), 'utf8')};storiesData`) as {
    title: string;
    excerpt: string;
    content: string;
  }[];
  const list = fs.readFileSync(path.join(root, 'site/docs/blog-corrections.md'), 'utf8').split('## 사연에서 바꾼 말')[1]!.split('\n## ')[0]!;
  const edits = list.split('\n').filter((line) => line.startsWith('| ')).slice(1).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  expect(edits.length).toBeGreaterThan(0);
  const expected = old.map(({ title, excerpt, content }, index) => {
    const story: Record<string, string> = { title, excerpt, body: content };
    for (const [, field, before, after] of edits.filter(([slug]) => slug === stories[index]!.slug)) {
      expect(story[field!]).toContain(before);
      story[field!] = story[field!]!.replace(before!, after!);
    }
    return story;
  });
  expect(stories.map(({ title, excerpt, body }) => ({ title, excerpt, body }))).toEqual(expected);
});

test('바로잡는 글은 근거가 있고 숫자가 그 근거에 있다', () => {
  const notes = (stories as Story[]).filter(({ note }) => note);
  expect(notes).toHaveLength(8);
  for (const { slug, body, note } of notes) {
    const { text, cites } = note!;
    expectPlain(text);
    expect(text.length, slug).toBeLessThanOrEqual(200);
    for (const cite of cites) expect(() => assertQuote(cite)).not.toThrow();
    expect(cites.length, slug).toBeGreaterThan(0);
    // 학원 사연의 금액은 조문이 아니라 사연에 적힌 숫자와 그 셈이다
    let rest = text;
    if (slug === 'academy-cancellation-penalty') {
      const paid = ['200만원', '67만원', '60만원'];
      for (const amount of paid) expect(body).toContain(amount);
      expect(200 - 67 - 60).toBe(73);
      for (const amount of [...paid, '73만원']) rest = rest.replaceAll(amount, '');
    }
    expect(missing(rest, cites.map(({ source }) => source))).toEqual([]);
  }
});
