import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const load = () => import('../src/data/menu.ts');
beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

test.each([undefined, '', 'off', 'true', '1', 'ON', 'on '])('PUBLIC_ASK가 %j이면 직접 질문이 꺼진다', async (value) => {
  vi.stubEnv('PUBLIC_ASK', value);
  const { ASK_ON, ASK_BETA, MENU } = await load();
  expect([ASK_ON, ASK_BETA]).toEqual([false, false]);
  expect(MENU.map(({ href }) => href)).toEqual(['/', '/story', '/blog', '/contact']);
});

test.each([
  ['on', false],
  ['beta', true],
])('PUBLIC_ASK가 %s이면 켜진다', async (value, beta) => {
  vi.stubEnv('PUBLIC_ASK', value);
  const { ASK_ON, ASK_BETA, MENU } = await load();
  expect([ASK_ON, ASK_BETA]).toEqual([true, beta]);
  expect(MENU.map(({ href }) => href)).toContain('/ask');
});
