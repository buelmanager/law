import fs from 'node:fs';
import path from 'node:path';
import { build, preview } from 'astro';
import { chromium, type Page } from 'playwright-core';
import { serveVercel } from './vercel.ts';

const root = path.join(import.meta.dirname, '../..');

/** srcDir의 화면을 임시 폴더에 빌드한다. env는 이 빌드에만 쓴다. 광고는 env에 PUBLIC_ADS: ''를 준 빌드에만 있다. 빌드끼리 .astro를 함께 쓰므로 한 번에 하나만 돌린다. */
async function make(srcDir: string, env: Record<string, string>) {
  // Astro가 만든 파일을 옮겨 오므로 같은 디스크에 있어야 한다
  fs.mkdirSync(path.join(root, '.astro'), { recursive: true });
  const outDir = fs.mkdtempSync(path.join(root, '.astro/test-'));
  const config = { root, srcDir, outDir, logLevel: 'error' } as const;
  const before = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'production', PUBLIC_ADS: 'off' }, env);
  try {
    await build(config);
  } finally {
    // process.env를 통째로 바꾸면 vi.stubEnv가 다른 것을 고친다
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  }
  return config;
}

/** 빌드해서 연다 */
export async function serve(srcDir: string, env: Record<string, string> = {}) {
  const config = await make(srcDir, env);
  const server = await preview({ ...config, server: { port: 0 } });
  return {
    outDir: config.outDir,
    url: `http://localhost:${server.port}`,
    async stop() {
      await server.stop();
      fs.rmSync(config.outDir, { recursive: true });
    },
  };
}

/** 빌드해서 Vercel처럼 연다: vercel.json의 머리말과 이동, api/의 함수까지. 로그인도 비밀값도 없이 이 컴퓨터에서만 돈다. */
export async function serveSite(env: Record<string, string> = {}) {
  const { outDir } = await make('./src', { PUBLIC_ADS: '', ...env });
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const server = await serveVercel({ dir: outDir, config });
  return {
    outDir,
    config,
    url: server.url,
    async stop() {
      await server.stop();
      fs.rmSync(outDir, { recursive: true });
    },
  };
}

/** 시험이 진짜 광고나 다른 사이트를 부르지 않는다 */
const NO_NETWORK = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1';
const chrome = { channel: 'chrome', headless: true, args: [NO_NETWORK] };
/** 뒤로 갈 때 화면을 그대로 되살리는 브라우저의 보관(bfcache)을 켠다. Playwright는 꺼 두는데, 켜면 goBack이 끝나지 않아 goHistory를 쓴다. */
const keepPages = { ignoreDefaultArgs: ['--disable-back-forward-cache'] };

/** 이 컴퓨터의 Chrome을 임시 프로필로, 창 없이 띄운다 */
export const launch = (options: { keepPages?: boolean } = {}) => chromium.launch({ ...chrome, ...(options.keepPages && keepPages) });

/** 프로필을 dir에 남기며 띄운다 */
export const launchProfile = (dir: string, args: string[] = []) =>
  chromium.launchPersistentContext(dir, { ...chrome, ...keepPages, args: [...chrome.args, ...args] });

export async function goHistory(page: Page, delta: number, pathname: string) {
  await page.evaluate((delta) => void setTimeout(() => history.go(delta)), delta);
  await page.waitForFunction((pathname) => location.pathname === pathname, pathname);
  await page.waitForTimeout(500); // 비우려고 다시 열 수 있다
}

/** 앞 화면이 넘긴 것처럼 꾸민다. src/scripts/handoff.ts와 같은 꼴이다. */
export const pass = (page: Page, path: string, state: unknown) =>
  page.evaluate(async (content) => {
    const base64 = (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) => btoa(Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join(''));
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const text = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(content));
    sessionStorage.setItem('handoff', base64(await crypto.subtle.exportKey('raw', key)));
    window.name = `${base64(iv)}.${base64(text)}`;
  }, JSON.stringify({ path, state }));
