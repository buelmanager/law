import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { goHistory, launchProfile, serveSite } from './harness.ts';
import { serveVercel, type Deployment } from './vercel.ts';

// 같은 주소에 새 사이트를 올린 뒤, 전에 온 브라우저가 무엇을 보는지 실제 옛 파일로 본다.
// 5282d4f의 vercel.json은 마지막 규칙이 모든 파일(화면, 스크립트, sw.js)에 1년 저장을 붙였다. 운영은 2026-12-25까지 이렇게 답했다.
const OLD_COMMIT = '5282d4f';
// 1년 저장을 멈춘 뒤(2026-12-26)의 판
const LATE_COMMIT = '26c2f1d';
const ROOT = path.join(import.meta.dirname, '../../..');
const hasOld = spawnSync('git', ['cat-file', '-e', `${LATE_COMMIT}:web/index.html`], { cwd: ROOT }).status === 0;
vi.setConfig({ testTimeout: 60_000 });

let built: Awaited<ReturnType<typeof serveSite>>;
let folder: string;
let old: Deployment;
let late: Deployment;
let next: Deployment;

let site: Awaited<ReturnType<typeof serveVercel>>;
/** 우리 화면으로 이어지는 링크가 있는 다른 사이트(검색 결과) */
let search: http.Server;
let context: BrowserContext;
let page: Page;

const checkout = (commit: string): Deployment => {
  const dir = path.join(folder, commit);
  fs.mkdirSync(dir);
  const tar = spawnSync('git', ['archive', commit, 'web'], { cwd: ROOT, maxBuffer: 50_000_000 });
  spawnSync('tar', ['x', '-C', dir], { input: tar.stdout });
  return { dir: path.join(dir, 'web'), config: JSON.parse(fs.readFileSync(path.join(dir, 'web/vercel.json'), 'utf8')) };
};

describe.skipIf(!hasOld)('전에 온 브라우저', () => {
  beforeAll(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lawbot-old-'));
    old = checkout(OLD_COMMIT);
    late = checkout(LATE_COMMIT);
    built = await serveSite();
    next = { dir: built.outDir, config: built.config };
  }, 120_000);
  afterAll(async () => {
    await built?.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  beforeEach(async () => {
    site = await serveVercel(old);
    search = http.createServer((request, response) =>
      response.writeHead(200, { 'content-type': 'text/html' }).end(`<a href="${site.url}${decodeURIComponent(request.url!.slice(2))}">결과</a>`),
    );
    await new Promise<void>((done) => search.listen(0, done));
    context = await launchProfile(path.join(folder, `profile-${Date.now()}`));
  });
  afterEach(async () => {
    await context.close();
    await site.stop();
    search.closeAllConnections();
    search.close();
  });

  /** 주소를 직접 연다 */
  const visit = async (address: string) => {
    page = await context.newPage();
    await page.goto(site.url + address).catch(() => {}); // 열리는 도중에 다시 열릴 수 있다
  };
  /** 다른 사이트의 링크로 들어온다. Chrome은 이렇게 연 화면을 따로 저장한다. */
  const arrive = async (address: string) => {
    page = await context.newPage();
    await page.goto(`http://localhost:${(search.address() as net.AddressInfo).port}/?${encodeURIComponent(address)}`);
    await page.getByRole('link').click();
    await page.waitForURL((url) => url.hostname === '127.0.0.1');
  };
  const isNew = () => page.locator('main#main').count();
  const expectNew = () => expect.poll(() => isNew().catch(() => 0), { timeout: 15_000 }).toBe(1);
  const expectOld = async () => {
    await page.waitForTimeout(3500);
    expect(await isNew()).toBe(0);
  };
  /** 옛 사이트에 왔다 간다 */
  const before = async (...visits: (() => Promise<void>)[]) => {
    for (const go of visits) {
      await go();
      await page.waitForLoadState();
      expect(await isNew()).toBe(0);
      await page.waitForTimeout(1500); // 서비스 워커가 심길 때까지
      await page.close();
    }
    site.deploy(next);
  };
  const registrations = () => page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, (await caches.keys()).length]);

  test('첫 화면에 온 적이 있으면 옛 화면이 잠깐 보인 뒤 새 화면이 되고, 옛 서비스 워커는 사라진다', async () => {
    await before(() => visit('/'));
    await visit('/');
    expect(await isNew()).toBe(0);
    await expectNew();
    expect(await page.getByRole('heading', { level: 1 }).innerText()).toContain('지금 무슨 일이');
    await expect.poll(registrations).toEqual([0, 0]);
    // 같은 주소를 되풀이해 열지 않는다
    await page.waitForTimeout(3000);
    expect(site.asked().filter((address) => address === '/').length).toBeLessThanOrEqual(2);
    expect(site.asked().filter((address) => address === '/sw.js').length).toBe(1);
  });

  test('첫 화면에 온 적이 있으면 어느 옛 화면으로 다시 오든 새 화면이 되고, 다음부터는 바로 새 화면이다', async () => {
    await before(() => visit('/'), () => visit('/story?category=labor'), () => arrive('/blog'), () => visit('/chat?category=housing'), () => arrive('/contact'));
    await arrive('/blog');
    await expectNew();
    expect(new URL(page.url()).pathname).toBe('/blog');
    for (const go of [() => visit('/story?category=labor'), () => arrive('/contact'), () => visit('/'), () => arrive('/blog')]) {
      await go();
      await page.waitForLoadState();
      expect(await isNew(), page.url()).toBe(1);
    }
    await visit('/chat?category=housing');
    await page.waitForURL('**/ask?category=housing');
  });

  test('주소 끝에 #이 붙은 옛 화면도 새로 열린다', async () => {
    await before(() => visit('/#faq'));
    await visit('/#faq');
    await expectNew();
  });

  test('홈 화면에 둔 옛 앱을 열어도 새 화면이다', async () => {
    await before(() => visit('/chat.html?source=pwa'));
    await visit('/chat.html?source=pwa');
    await expectNew();
    expect(new URL(page.url()).pathname).toBe('/ask');
  });

  test('1년 저장을 멈춘 뒤에 온 브라우저는 바로 새 화면을 본다', async () => {
    site.deploy(late);
    await before(() => visit('/'), () => visit('/blog'));
    for (const address of ['/blog', '/']) {
      await visit(address);
      expect(await isNew(), address).toBe(1);
    }
    await expect.poll(registrations, { timeout: 10_000 }).toEqual([0, 0]);
  });

  test('옛 서비스 워커가 바뀌는 동안 새 화면에 쓴 글은 사라지지 않는다', async () => {
    await before(() => visit('/'));
    await visit('/contact');
    expect(await isNew()).toBe(1);
    await page.getByLabel('내용 (꼭 적어 주세요)').fill('쓰던 글');
    await expect.poll(registrations, { timeout: 15_000 }).toEqual([0, 0]);
    await page.waitForTimeout(1500);
    expect(await page.getByLabel('내용 (꼭 적어 주세요)').inputValue()).toBe('쓰던 글');
  });

  // 서비스 워커는 첫 화면과 채팅에서만 심었다
  test('블로그와 사연으로만 왔어도 새 화면을 한 번 보면 저장된 옛 화면이 지워진다', async () => {
    await before(() => arrive('/blog'), () => visit('/story'), () => arrive('/contact'));
    await arrive('/guide/severance-pay-unpaid');
    await expect.poll(() => site.asked()).toContain('/config.js');
    await page.waitForTimeout(500);
    await page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link', { name: '법률 사연' }).click();
    await page.waitForURL('**/story');
    expect(await isNew()).toBe(1);
    for (const address of ['/blog', '/contact']) {
      await arrive(address);
      expect(await isNew(), address).toBe(1);
    }
    // 한 번뿐이다
    expect(site.asked().filter((address) => address === '/config.js')).toHaveLength(1);
  });

  test('Clear-Site-Data를 따르지 않는 브라우저도 새 화면을 한 번 본 뒤에는 메뉴를 눌러 옛 화면으로 가지 않는다', async () => {
    await before(() => visit('/blog'), () => visit('/story'), () => visit('/contact'));
    const headers = next.config.headers!.filter(({ headers }) => headers.every(({ key }) => key !== 'Clear-Site-Data'));
    expect(headers.length).toBeLessThan(next.config.headers!.length);
    site.deploy({ ...next, config: { ...next.config, headers } });
    await visit('/guide/severance-pay-unpaid');
    await expect.poll(() => site.asked()).toContain('/styles.css');
    for (const [name, address] of [['법률 사연', '/story'], ['블로그', '/blog'], ['문의', '/contact']]) {
      await page.getByRole('navigation', { name: '메뉴', exact: true }).getByRole('link', { name }).click();
      await page.waitForURL(`**${address}`);
      expect(await isNew(), address).toBe(1);
    }
  });

  test('저장된 옛 화면이 스크립트를 새로 받으면 새 화면이 된다', async () => {
    const { config } = old;
    const headers = [...config.headers!, { source: '/(.*)\\.js', headers: [{ key: 'Cache-Control', value: 'no-store' }] }];
    site.deploy({ ...old, config: { ...config, headers } });
    await before(() => arrive('/blog'), () => visit('/story'));
    await arrive('/blog');
    await expectNew();
    await visit('/story');
    expect(await isNew()).toBe(1);
  });

  // 닿을 길이 없는 경우를 적어 둔다. 저장된 화면이 우리 서버에 아무것도 묻지 않는다.
  test('블로그로만 온 적이 있고 그 화면을 다시 열면 옛 화면이다. 새로고침하면 새 화면이다', async () => {
    await before(() => visit('/blog'));
    await visit('/blog');
    await expectOld();
    expect(site.asked()).toEqual([]);
    await page.reload();
    expect(await isNew()).toBe(1);
  });

  test('서비스 워커가 없는 브라우저면 첫 화면에 온 적이 있어도 옛 화면이다', async () => {
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'serviceWorker', { value: { register: async () => {} } }));
    await before(() => visit('/'));
    await visit('/');
    await expectOld();
    expect(site.asked()).toEqual([]);
  });

  test('처음 온 브라우저에는 저장된 것을 지우라고 하지 않고, 뒤로 가면 쓰던 글이 그대로 있다', async () => {
    site.deploy(next);
    await visit('/contact');
    await page.getByLabel('내용 (꼭 적어 주세요)').fill('쓰던 글');
    await page.getByRole('link', { name: '블로그' }).first().click();
    await page.waitForURL('**/blog');
    await page.waitForTimeout(500);
    await goHistory(page, -1, '/contact');
    expect(await page.getByLabel('내용 (꼭 적어 주세요)').inputValue()).toBe('쓰던 글');
    expect(site.asked()).not.toContain('/config.js');
    expect(site.asked().filter((address) => address === '/styles.css')).toHaveLength(1);
  });
});
