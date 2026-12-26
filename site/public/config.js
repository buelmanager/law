// 옛 사이트의 스크립트 자리(config.js와 그 밖의 모든 .js, vercel.json). 저장된 옛 화면이 스크립트를 새로 받으면 새 화면을 연다.
// 이 파일이 갈 때 붙는 Clear-Site-Data가 저장된 옛 화면을 모두 지운다. 새 화면도 그 일만 시키려고 부른다(src/scripts/old-site.ts).
fetch(location.href, { cache: 'reload' }).then(
  () => location.reload(),
  () => {},
);
