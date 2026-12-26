import { expect, test } from 'vitest';
import { parsePost } from '../src/lib/post.ts';

const BODY = `
첫 문장입니다.[[cite:0]][[cite:1]] 근거 없는 문장입니다. “먼저 보내세요. 그다음 물어보세요.”라고 적으세요.[[cite:2]]

## 소제목입니다

앞의 한 줄.

- 하나입니다.[[cite:0]] 둘입니다.
- 셋입니다.

끝.
`;

test('소제목으로 나누고, 문장마다 자기 근거의 번호를 붙인다', () => {
  expect(parsePost(BODY)).toEqual([
    {
      title: undefined,
      blocks: [
        {
          list: false,
          items: [
            [
              { text: '첫 문장입니다.', cites: [0, 1] },
              { text: '근거 없는 문장입니다.', cites: [] },
              { text: '“먼저 보내세요. 그다음 물어보세요.”라고 적으세요.', cites: [2] },
            ],
          ],
        },
      ],
    },
    {
      title: '소제목입니다',
      blocks: [
        { list: false, items: [[{ text: '앞의 한 줄.', cites: [] }]] },
        {
          list: true,
          items: [
            [
              { text: '하나입니다.', cites: [0] },
              { text: '둘입니다.', cites: [] },
            ],
            [{ text: '셋입니다.', cites: [] }],
          ],
        },
        { list: false, items: [[{ text: '끝.', cites: [] }]] },
      ],
    },
  ]);
});

test('첫 소제목 앞에 글이 없으면 빈 구역을 만들지 않는다', () => {
  expect(parsePost('## 하나\n\n글입니다.').map(({ title }) => title)).toEqual(['하나']);
});
