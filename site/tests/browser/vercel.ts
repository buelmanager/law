import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { getTransformedRoutes } from '@vercel/routing-utils';
import { POST } from '../../api/contact.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** vercel.json과 화면 파일 */
export interface Deployment {
  dir: string;
  config: Parameters<typeof getTransformedRoutes>[0];
}

/**
 * Vercel처럼 답한다. vercel.json은 Vercel CLI가 쓰는 변환기로 풀고, 풀린 규칙은 Vercel이 적은 차례로 따른다:
 * 이동 → 머리말 → 파일과 함수 → rewrites → 404.html. (https://vercel.com/docs/build-output-api/v3/configuration)
 * deploy()로 같은 주소의 판을 바꿀 수 있다.
 */
export async function serveVercel(first: Deployment) {
  // 진짜 봇 키가 있으면 시험 문의가 운영자의 방으로 간다
  if (process.env.TELEGRAM_BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN을 지우고 다시 돌리세요');
  let site = read(first);
  /** 서버에 온 요청 */
  let asked: string[] = [];

  const server = http.createServer(async (request, response) => {
    const { pathname, search } = new URL(request.url!, 'http://site');
    asked.push(pathname + search);
    const headers: Record<string, string> = { 'cache-control': 'public, max-age=0, must-revalidate' };
    let file = pathname;
    for (const route of site.routes) {
      if ('handle' in route) {
        if (route.handle === 'filesystem' && (site.files.has(file) || file === '/api/contact')) break;
        continue;
      }
      const found = new RegExp(route.src!).exec(file);
      if (!found) continue;
      const fill = (text: string) => text.replace(/\$(\d)/g, (_, n) => found[n] ?? '');
      if (route.status && route.headers?.Location) {
        const [to, query] = fill(route.headers.Location).split('?');
        const all = new URLSearchParams([...new URLSearchParams(query), ...new URLSearchParams(search)]);
        return void response.writeHead(route.status, { ...headers, location: to + (all.size ? `?${all}` : '') }).end();
      }
      for (const [name, value] of Object.entries(route.headers ?? {})) headers[name.toLowerCase()] = value;
      if (route.dest) file = fill(route.dest).split('?')[0]!;
    }

    if (file === '/api/contact') {
      if (request.method !== 'POST') return void response.writeHead(405, headers).end();
      const answer = await POST(
        new Request(`http://${request.headers.host}${request.url}`, {
          method: 'POST',
          headers: { ...(request.headers as Record<string, string>), 'x-forwarded-for': request.socket.remoteAddress! },
          body: Readable.toWeb(request) as ReadableStream,
          duplex: 'half',
        } as RequestInit),
      );
      return void response.writeHead(answer.status, { ...headers, ...Object.fromEntries(answer.headers) }).end(await answer.text());
    }
    const name = site.files.get(file) ?? site.files.get('/404');
    if (!name) return void response.writeHead(404, headers).end();
    const body = fs.readFileSync(path.join(site.dir, name));
    response.writeHead(site.files.has(file) ? 200 : 404, { ...headers, 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream' }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));

  return {
    url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
    asked: () => asked,
    deploy(next: Deployment) {
      site = read(next);
      asked = [];
    },
    stop() {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}

function read({ dir, config }: Deployment) {
  const { routes, error } = getTransformedRoutes(config);
  if (error) throw new Error(`vercel.json: ${error.message}`);
  const names = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) => path.extname(name));
  // cleanUrls면 화면은 .html을 뗀 주소에만 있다
  return { dir, routes: routes!, files: new Map(names.map((name) => [`/${name}`.replace(/\.html$/, '').replace(/(^|\/)index$/, '$1').replace(/(.)\/$/, '$1'), name])) };
}
