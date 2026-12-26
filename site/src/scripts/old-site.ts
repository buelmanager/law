// 옛 사이트는 같은 주소의 화면을 1년 동안 저장하고 묻지 말라고 했다(2026-12-25까지). 새 화면에서 메뉴를 누른 사람이 저장된 옛 화면을
// 보지 않게 지운다. 모든 화면이 부른다(Base.astro). 저장된 것이 모두 1년을 넘기는 2027년 12월 25일 뒤에는 지워도 된다.

// 옛 서비스 워커를 대신한 public/sw.js가 새 화면인지 묻는다. 대답하지 않으면 옛 화면으로 보고 다시 연다.
navigator.serviceWorker?.addEventListener('message', ({ source }) => source?.postMessage(''));

/** 옛 사이트와 새 사이트에 다 있는 주소. styles.css는 마지막에 바꾼다: 도중에 끊기면 다음 화면에서 다시 한다. */
const SHARED = ['/', '/story', ...['labor', 'housing', 'consumer', 'traffic'].map((area) => `/story?category=${area}`), '/blog', '/contact', '/styles.css'];

void clearOld();

async function clearOld(): Promise<void> {
  try {
    // force-cache는 저장된 것이 있으면 오래돼도 그것을 준다. 없으면 한 줄짜리 파일을 한 번 받고, 다음부터는 저장된 그것을 본다.
    const saved = await (await fetch('/styles.css', { cache: 'force-cache' })).text();
    // 화면의 응답에 Clear-Site-Data를 붙이면 뒤로 갔을 때 쓰던 글이 사라지므로, 전에 온 브라우저만 한 번 부른다
    if (saved.startsWith('/* 새 사이트')) return;
    await fetch('/config.js', { cache: 'reload' });
    // Safari는 저장된 것을 지우지 않았다(iOS 26.4에서 확인). 하나씩 새것으로 바꾼다.
    for (const address of SHARED) await fetch(address, { cache: 'reload' });
  } catch {
    // 연결이 끊겼다. 다음 화면에서 다시 본다
  }
}
