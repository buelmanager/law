import { expect, test } from 'vitest';
import { findGuide, GUIDES } from '../src/data/guides.ts';

test('없는 안내를 가리키면 던져서 빌드가 멈춘다', () => {
  expect(findGuide(GUIDES[0]!.slug)).toBe(GUIDES[0]);
  expect(() => findGuide('no-such-guide')).toThrow('없는 안내다: no-such-guide');
});
