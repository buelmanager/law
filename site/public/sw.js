// 옛 사이트(2026년)가 심어 둔 서비스 워커의 자리. 전에 온 브라우저가 스스로 새로 받아 간다.
// 저장된 것을 지우고, 열려 있는 옛 화면을 새 화면으로 바꾸고, 사라진다. 새 사이트는 서비스 워커를 쓰지 않는다.
// 이 파일을 지우면 옛 서비스 워커가 그 브라우저에 그대로 남는다.
const answered = new Set();
self.addEventListener('message', ({ source }) => answered.add(source.id));
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(leave()));

async function leave() {
  for (const name of await caches.keys()) await caches.delete(name);
  await self.clients.claim();
  // 새 화면은 대답한다(src/scripts/old-site.ts). 쓰던 글이 있을 수 있어 건드리지 않는다.
  const windows = await self.clients.matchAll({ type: 'window' });
  for (const client of windows) client.postMessage('');
  if (windows.length > 0) await new Promise((done) => setTimeout(done, 2000));
  await self.registration.unregister();
  for (const client of windows) {
    if (answered.has(client.id)) continue;
    const url = client.url.split('#')[0]; // #이 남으면 같은 화면 안의 이동이 되어 새로 열리지 않는다
    try {
      // 저장된 옛 화면을 새것으로 바꾼 뒤에만 연다. 그러지 않으면 옛 화면이 다시 열려 이 파일을 또 부른다.
      const { ok } = await fetch(url, { cache: 'reload' });
      if (ok) await client.navigate(url);
    } catch {
      // 연결이 끊겼거나, 이 일을 못 하는 브라우저다. 다음에 열 때 새 화면이 나온다
    }
  }
}
