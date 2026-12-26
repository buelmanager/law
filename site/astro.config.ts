import { defineConfig } from 'astro/config';
import { SITE } from './src/data/site.ts';

// 주소는 /ask, /story/<글>처럼 끝에 /가 없다. 그래서 화면마다 ask.html 같은 파일로 만든다.
export default defineConfig({
  site: SITE.url,
  trailingSlash: 'never',
  build: { format: 'file' },
  devToolbar: { enabled: false },
});
