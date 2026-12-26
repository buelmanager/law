// 광고 스크립트를 싣는다. 막히거나 보여 줄 광고가 없으면 자리를 없앤다.
const hideAd = () => {
  for (const ad of document.querySelectorAll<HTMLElement>('.ad')) ad.hidden = true;
};
// 광고 스크립트가 data-ad-onfail에 적힌 이름으로 부른다
Object.assign(window, { hideAd });

// 다른 화면이 넘기려던 글(handoff.ts)이 탭의 이름에 남아 있어도 광고 스크립트가 읽지 못하게 먼저 비운다
window.name = '';

// 화면에 맞는 광고 하나만 남긴다
for (const ins of document.querySelectorAll<HTMLElement>('.ad ins')) if (!matchMedia(ins.dataset.media!).matches) ins.remove();

const script = document.createElement('script');
script.async = true;
script.src = 'https://t1.daumcdn.net/kas/static/ba.min.js';
script.onerror = hideAd;
if (document.querySelector('.ad ins')) document.body.append(script);
else hideAd();
