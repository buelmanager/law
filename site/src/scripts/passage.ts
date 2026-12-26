// 블로그 문단에서 근거를 누르면 그 근거가 받치는 문장만 답 문장(claim-text)으로 삼는다.
// 형광펜을 칠하고 지우는 것은 article-panel.ts가 한다.
import './article-panel.ts';

document.addEventListener(
  'click',
  (event) => {
    const cite = event.target instanceof Element && event.target.closest<HTMLElement>('.cite');
    if (!cite) return;
    for (const sentence of cite.closest('.claim')!.querySelectorAll<HTMLElement>('[data-by]')) {
      sentence.classList.toggle('claim-text', sentence.dataset.by!.split(' ').includes(cite.dataset.source!));
    }
  },
  true,
);
