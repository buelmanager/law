// 목록에서 고른 분야만 보인다. 고른 분야는 주소의 # 뒤에 있어 새로고침하거나 뒤로 가도 그대로다.
const library = document.querySelector<HTMLElement>('.library')!;
const belts = [...library.querySelectorAll<HTMLElement>('.belt')];
const links = [...library.querySelectorAll<HTMLAnchorElement>('nav a')];

function choose(only: string): void {
  if (!links.some(({ hash }) => hash === `#${only}`)) return;
  library.dataset.only = only;
  for (const belt of belts) belt.hidden = only !== 'all' && belt.id !== only;
  for (const link of links) {
    if (link.hash === `#${only}`) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
}

/** 주소가 가리키는 분야. 옛 목록의 주소가 /story/?category=labor였다. */
function chooseFromAddress(): void {
  choose('all');
  choose(new URLSearchParams(location.search).get('category') ?? '');
  choose(location.hash.slice(1));
}
chooseFromAddress();
addEventListener('hashchange', chooseFromAddress);
// #main으로 옮기면 주소에서 고른 분야가 지워진다. 초점만 보낸다.
document.querySelector('.skip')!.addEventListener('click', (event) => {
  event.preventDefault();
  document.querySelector('main')!.focus();
});
// 화면이 먼저 바뀌어야 브라우저가 바뀐 자리로 간다
library.addEventListener('click', (event) => {
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href^="#"]');
  if (link && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) choose(link.hash.slice(1));
});
