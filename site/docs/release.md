# 공개하기

새 사이트를 지금 주소 **https://lawbot-public.vercel.app** 에 올리는 순서다. 새 주소도, 다른 회사 계정도 필요 없다. 배포는 사용자가 "하자"고 한 뒤에만 한다.
첫 공개에는 직접 질문(AI 답변)이 없다. 답변 시험에서 떨어졌기 때문이다. 상황별 안내 20개, 사연 80개, 블로그 17개, 문의를 연다.

공개 저장소 `law`의 `main`에 코드를 올리면 Vercel이 저절로 만들어 공개한다. 빌드가 실패하면 지금 화면이 그대로 남는다. 빌드 명령, 결과 폴더, 머리말, 이동은 모두 `site/vercel.json`에 있어 Vercel의 설정 화면에서 바꿀 것은 **Root Directory 하나**다.

## 1. 정한 것

| 정한 것 | 내용 |
|---|---|
| 주소 | 지금 주소 그대로. `src/data/site.ts`의 `url`에 적혀 있고 환경 변수로 바꾸지 않는다 |
| 문의를 언제 지울지 | 답장을 마치면 지우고, 늦어도 6개월 안에 지운다. 텔레그램 방에서 저절로 지워지지 않으니 직접 지운다 |
| 개인정보 책임자와 메일 | `src/data/site.ts`의 `privacyOfficer`. 개인정보 안내 화면에만 나온다 |
| 광고(AdFit) | 지금 사이트의 광고를 이어서 보인다(8번) |
| 직접 질문 | 답변 시험에 합격할 때까지 끈다. 켤 때는 처음 몇 주를 "시험 중"으로 연다(9번) |

아직 정하지 않은 것:

- **개인정보 안내가 충분한지.** 지금 화면은 "하는 일을 적은 안내"다. 연락처를 받고 해외 서비스(Vercel, 텔레그램)를 거치므로 법이 정한 처리방침에 다른 항목이 더 필요할 수 있다. 확인하지 못했다. 개인정보보호위원회의 처리방침 작성지침과 견주어 보기를 권한다.
- **저장소의 LICENSE.** `CLAUDE.md`는 "오픈소스"라고 하는데 LICENSE 파일이 없다. 파일이 없으면 다른 사람이 쓸 권리가 없다. 고르면 파일을 더한다. 비워 두고 열어도 된다.

## 2. 사용자가 할 일

1. **텔레그램 비밀값 두 개를 Vercel에 넣는다.** 이미 있는 봇을 쓴다: [contact-setup.md](contact-setup.md). 넣지 않으면 문의가 모두 "지금은 보내지 못했습니다"로 끝난다.
2. **Vercel이 우리 자료로 AI를 학습시키지 않게 끈다.** 무료 요금제는 약관(3항)에 따라 켜져 있는 것이 기본이다. Vercel 화면 왼쪽 위에서 팀을 고르고 Settings → Data Preferences에서 opt-out으로 바꾼다. 문의가 지나가는 곳이므로 문의를 열기 전에 하기를 권한다.
3. **옛 상담 신청 화면이 쓰던 Web3Forms 키를 없앤다**(권장). 새 사이트는 쓰지 않는다. 그 화면이 저장된 브라우저에서는 1년 가까이 옛 신청서가 다시 열릴 수 있다. 키가 없으면 보낸 사람이 실패를 바로 안다.

## 3. 법령 다시 확인 (우리가 한다)

공개 직전에, 그리고 법이 바뀌는 날마다 한다. 고친 뒤에는 4번의 4를 다시 한다. 다음에 바뀌는 날은 `corpus/README.md`에 있다. 저장소 맨 위에서:

```bash
rm -rf tools/corpus/.cache                                    # 전에 받아 둔 원문을 쓰지 않게
.venv/bin/python tools/corpus/fetch_laws.py verify            # 바뀐 조문이 나온다
.venv/bin/python tools/corpus/fetch_laws.py verify --fix      # 공식 원문으로 고친다. 새로 생긴 조문과 별표는 fetch로 받는다
HF_HOME=<모델 폴더> HF_HUB_OFFLINE=1 .venv/bin/python -m tools.corpus.build_vectors
```

1. 바뀐 조문을 인용한 안내, 블로그, 사연의 "바로잡음"을 찾아 사람이 다시 읽는다. 저장소 맨 위에서, `verify`가 알려 준 조문마다:

   ```bash
   ID='주택임대차보호법 제3조의3'
   grep -rlF "\"$ID\"" site/src/content                       # 안내와 블로그
   node -p "JSON.parse(fs.readFileSync('site/src/data/stories.json')).filter((s) => s.note?.cites.some((c) => c.source === process.argv[1])).map((s) => s.slug).join('\n')" "$ID"   # 바로잡음이 있는 사연
   ```

   인용 구절이 사라졌으면 `pnpm test`와 빌드가 멈추지만, **구절은 그대로인데 뜻이 바뀐 것은 잡지 못한다.**
2. 이미 날짜가 잡힌 두 번은 이 글을 본다. 사연의 바로잡음은 이 네 법을 인용하지 않는다.

   **2027년 1월 1일:**
   - 근로기준법: 안내 `overtime-pay-missing`, `severance-pay-unpaid`, `told-not-to-come`, `wages-unpaid`, `workplace-bullying` / 블로그 `minimum-wage-check`, `severance-pay-one-year`, `small-business-dismissal`, `unpaid-wages-company-closed`, `workplace-bullying-report`
   - 고용보험법과 시행령: 안내 `severance-pay-unpaid`, `told-not-to-come`, `wages-unpaid`, `workplace-bullying` / 블로그 `severance-pay-one-year`, `small-business-dismissal`
   - 상법: 안내 `drunk-driving-caught`, `hit-and-run`, `insurance-not-filed`, `parked-car-scratched` / 블로그 `hit-and-run-compensation`, `rear-end-fault-ratio`

   **2027년 1월 21일:**
   - 전자상거래법과 시행령: 안내 `broken-product`, `online-clothes-refund`, `refund-not-paid` / 블로그 `defective-product-remedies`, `online-shopping-refund`, `unfair-terms-void`
3. `corpus/meta.json`의 `law_date`를 확인한 날로 바꾼다. 모든 화면의 "법령 기준일"이 이 값이다.
4. 날짜가 지나면 고쳐야 하는 글을 본다: [guide-review.md](guide-review.md)와 [blog-corrections.md](blog-corrections.md)의 "날짜가 박힌 말". "이날이 지나면 바로"라고 적은 줄은 날짜가 지나면 Vercel의 빌드가 멈춘다. **이미 올라간 화면은 저절로 바뀌지 않는다.** 2027년 5월 31일이 지나면 `home-in-auction`과 `jeonse-fraud-prevention`이 틀리니, 그 전에 고칠 날을 달력에 적어 둔다.

## 4. 올리기

### 1) 이 컴퓨터에서 확인

`src/data/site.ts`의 `privacyDate`를 공개하는 날로 바꾸고 `site/`에서:

```bash
pnpm install
pnpm check          # 타입, 전체 시험, 빌드, 화면 검사
pnpm run release    # 공개해도 되는 빌드인지까지. "문제 0개(공개 검사까지)"가 나와야 한다
```

공개 검사는 다음 가운데 하나라도 있으면 멈춘다. Vercel도 같은 검사를 하므로 어긋난 채 올리면 빌드가 실패한다.

- 문의를 지우는 기한이나 개인정보 책임자·메일이 비어 있다
- 지난 날짜가 박힌 글이 있다(3번의 4)
- 직접 질문이 켜져 있는데 합격 표시(`ASK_PASSED=yes`)가 없다

### 2) 공개 저장소에 올릴 브랜치 만들기

`rebuild/web`을 그대로 올리지 않는다. `docs/superpowers`의 작업 메모에 다른 서비스와 이 컴퓨터의 이야기가 있고, 지우는 커밋을 더해도 앞 커밋에 남는다. 두 폴더(`plans`, `specs`)를 빼고 한 커밋으로 합친 새 브랜치를 만들어 그것만 올린다. `rebuild/web`은 이 컴퓨터에만 둔다. 저장소 맨 위에서:

```bash
git fetch origin
git worktree add -b web-release ../lawbot-release origin/main   # 공개 저장소의 main 위에서 시작한다
cd ../lawbot-release
git merge --squash rebuild/web                                  # CLAUDE.md만 부딪힌다
git checkout rebuild/web -- CLAUDE.md                           # 새 구조로 고친 쪽을 쓴다
git rm -rqf docs/superpowers
git commit -m '새 사이트'
```

올리기 전에 확인한다. 다섯 줄이 모두 주석대로여야 한다.

```bash
git merge-base --is-ancestor 26c2f1d HEAD && echo 있음            # 있음: 운영 블로그의 수정이 기록에 남았다
git diff --stat 26c2f1d HEAD -- web                             # 아무것도 안 나옴: 고친 블로그가 되돌아가지 않았다
git ls-files docs/superpowers                                   # 아무것도 안 나옴
git log --format=%h origin/main..HEAD                           # 커밋 하나
git grep -nE '/(Volumes|Users)/[A-Za-z]|^(<<<<<<<|>>>>>>>)'     # 아무것도 안 나옴
```

- **`hf`에는 올리지 않는다(`git push hf` 금지).** 옛 `Dockerfile`로 새 서버가 만들어져 옛 채팅 서버가 멈출 수 있다. 까닭은 9번에 있다.

### 3) Vercel 설정

프로젝트 `lawbot-public`에서 본다. 바꾼 것은 다음 배포부터 쓰이고, 지금 열려 있는 화면은 그대로다.

| 자리 | 할 일 |
|---|---|
| Settings → Build and Deployment → Root Directory | `web`을 **`site`** 로 바꾼다. 그 아래 "Include files outside the root directory in the Build Step"은 켜 둔다(기본). 빌드가 `corpus/`를 읽는다 |
| Settings → Environment Variables | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`가 Secret으로, **Production에만** 있는지 본다. `PUBLIC_`로 시작하는 것과 `ASK_PASSED`가 없는지 본다 |
| 같은 화면의 "Enable access to System Environment Variables" | 켜 둔다. 꺼져 있으면 미리보기도 공개 검사를 받는다(안전한 쪽) |
| Analytics, Speed Insights | 켜지 않는다. 개인정보 안내에 적혀 있지 않다 |
| Settings → General → Vercel Toolbar | Production을 Off로 한다 |

### 4) 미리보기로 보고, 공개하기

Root Directory를 바꾼 뒤에 한다. 그러지 않으면 미리보기가 옛 사이트를 만든다.

```bash
git push origin web-release               # Vercel이 미리보기를 만든다. 아직 공개되지 않는다
git push origin web-release:main          # 미리보기를 보고 나서. 여기서 공개된다
```

- 미리보기 주소는 Vercel의 Deployments에 나온다. 로그인한 브라우저로만 열릴 수 있다. 검색에 잡히지 않게 Vercel이 `x-robots-tag: noindex`를 붙인다. 비밀값이 없으니 문의는 "지금은 보내지 못했습니다"가 맞다.
- 공개 빌드의 기록 끝에 "문제 0개(공개 검사까지)"가 있는지 본다.

## 5. 올린 뒤 확인

이 컴퓨터에서는 Vercel CLI의 빌드(로그인 없이)로 만든 규칙과 함수를 확인했고, 화면은 그 규칙대로 답하는 작은 서버로 시험했다. 진짜 서버와 다를 수 있다.

```bash
U=https://lawbot-public.vercel.app
curl -sI $U/contact | grep -iE 'cache-control|content-security|referrer|nosniff'   # 넷 다. no-store가 있으면 안 된다
curl -sI $U/ | grep -i content-security                       # frame-ancestors 'none'만
curl -sI $U/ | grep -i x-robots-tag                           # 아무것도 안 나옴
curl -sIL $U/chat.html | grep -iE '^HTTP|location'            # 308 /chat, 308 /ask, 200
curl -sIL "$U/story/?category=labor" | grep -iE '^HTTP|location'   # 308 /story?category=labor, 200
curl -sI $U/sw.js | grep -iE '^HTTP|clear-site|cache-control'      # 200, "cache", max-age=0
curl -s $U/script.js | head -1                                # "옛 사이트의 스크립트 자리"
for f in googled65512f23723aa94 naver4ad3b4033c241e8998bf0da4f91a4957 naverfb48a393bd1aca3e4c9b2f742564b8a2; do curl -sL -o /dev/null -w '%{http_code}\n' $U/$f.html; done   # 모두 200
curl -s $U/sitemap.xml | grep -c '<loc>'                      # 122
curl -sIL https://web-two-mauve.vercel.app/chat | grep -iE '^HTTP|location'        # 끝이 /ask, 200
```

- 문의 세 종류를 한 번씩 보내 방에 오는지 본다. 자바스크립트를 끄고도 한 번 보낸다.
- **문의 호출 제한 규칙**을 만든다(contact-setup.md의 5번).
- 첫 화면, 사연 하나, 블로그 하나에서 광고가 뜨는지, 콘솔에 막힌 것이 없는지 본다. 안내와 문의에는 광고가 없어야 한다.
- 전에 이 사이트에 온 적이 있는 휴대폰과 컴퓨터로 첫 화면을 열어 새 화면으로 바뀌는지 본다(7번).
- iPhone과 Android로 안내 하나를 끝까지 가 본다. 조문 열고 닫기, 뒤로 가기, 인쇄까지. iPhone에서는 Safari의 뒤로·앞으로 단추를 쓴 뒤 "인쇄하거나 PDF로 저장"을 누르면 인쇄 창이 뜨지 않는다(Safari의 한계). 그때 단추 아래에 다른 길이 나오고, 그대로 공유 → 프린트를 하면 인쇄되는지 본다.
- 카카오톡에 주소를 붙여 그림(`og.png`)이 나오는지 본다. 옛 그림이 나오면 카카오가 저장해 둔 것이다.

## 6. 검색 도구

주소가 같으니 새로 등록하지 않는다. 네이버 서치어드바이저와 구글 서치콘솔에서 `/sitemap.xml`을 다시 낸다. 인증 파일 4개와 첫 화면의 인증 태그는 그대로 있다. `.html`이 붙은 인증 주소가 한 번 이동(308)하는 것도 지금과 같다.

## 7. 저장된 옛 화면

옛 사이트는 2026년 12월 25일까지 화면, 스크립트, 서비스 워커를 "1년 동안 저장하고 다시 묻지 말라"고 했다. 같은 주소에 새 사이트를 올려도 전에 온 브라우저는 저장된 옛 화면을 열 수 있다. 실제 옛 파일과 그때의 머리말로 Chrome에서 본 결과다(`tests/browser/old-cache.test.ts`).

| 전에 온 사람 | 새 사이트를 올린 뒤 |
|---|---|
| 처음 오거나, 저장이 지워졌거나, 12월 26일 이후에 다시 온 적이 있음 | 바로 새 화면 |
| 12월 25일 전에 첫 화면이나 채팅에 온 적이 있음(어느 화면으로 다시 오든) | 옛 화면이 5초쯤 보인 뒤 새 화면. 그다음부터는 바로 새 화면 |
| 사연, 블로그, 상담 신청에만 왔는데 새 화면을 한 번이라도 봄(안내, 사연 하나, 블로그 글 하나 등 새로 생긴 주소) | 그때 저장된 옛 화면이 지워져, 그다음부터는 새 화면 |
| 사연, 블로그, 상담 신청에만 왔고 **그 주소를 그대로** 다시 엶 | **옛 화면 그대로.** 새로고침하거나 다른 화면으로 가면 새 화면 |
| 서비스 워커가 없는 브라우저(일부 앱 안의 브라우저 등) | 첫 화면에 온 적이 있어도 바로 위 줄과 같다 |

- 아래 두 줄의 사람에게는 닿을 길이 없다. 저장된 화면이 우리 서버에 아무것도 묻지 않는다. 늦어도 저장한 지 1년이 되면(2027년 12월 25일) 풀린다. 옛 글에는 틀린 내용이 있을 수 있다.
- iPhone(iOS 26.4 시뮬레이터의 Safari)은 주소로 열 때 저장된 화면을 쓰지 않고 서버에 물어, 바로 새 화면이 나왔다. 새 화면의 메뉴를 눌러 옛 화면으로 가지 않는 것도 보았다. 다른 브라우저는 보지 않았다.
- **지우지 않을 것:** `site/public/`의 `sw.js`, `config.js`, `styles.css`, `src/scripts/old-site.ts`, `vercel.json`의 `rewrites`와 `Clear-Site-Data`. 뒤의 것들은 2027년 12월 25일이 지나면 지워도 된다. `sw.js`는 언제 돌아올지 모르는 브라우저를 위해 계속 둔다.
- 화면의 응답에는 `Clear-Site-Data`나 `no-store`를 붙이지 않는다. 뒤로 갔을 때 이용자가 쓰던 글이 사라진다.

옛 주소 `web-two-mauve.vercel.app`(저장소 `lawbot`의 `apps/web/`)은 이미 모든 주소를 이 사이트로 보낸다. 건드리지 않는다.

## 8. 광고

| 화면 | 광고 |
|---|---|
| 첫 화면 | 맨 아래에 하나. 휴대폰 320x50, 넓은 화면 728x90. **직접 질문을 켜면 없어진다** |
| 사연과 블로그(목록과 글) | 하나씩, 300x250 |
| 안내, 물어볼 곳, 문의, 개인정보 안내, 404 | 없다 |

- 광고 스크립트는 같은 화면의 글을 읽을 수 있다. 그래서 답을 고르거나 글을 쓰는 화면에는 두지 않고, 글 쓰는 칸과 함께 있으면 화면 검사가 멈춘다.
- 광고 단위의 값은 `src/data/ads.ts`에 있다. 옛 사이트가 쓰던 것이라 같은 주소에서 심사를 다시 받지 않는다고 보았다. 화면의 모양이 바뀌었으니 AdFit 화면에서 상태를 한 번 본다.
- 끄려면 Vercel의 환경 변수에 `PUBLIC_ADS`를 `off`로 넣고 다시 배포한다. 개인정보 안내의 광고 문단도 함께 사라진다.
- 광고가 있는 화면의 보안 규칙은 끼워 넣기만 막는다. 진짜 광고가 어디서 무엇을 부르는지 다 알 수 없어 다른 규칙은 넣지 않았다.
- **공개한 뒤 확인할 것:** Vercel 약관 4항은 무료 요금제를 "personal or non-commercial use"로 제한한다. 광고가 상업적인지는 약관에 적혀 있지 않다. 예고 없이 멈출 수 있다고도 적혀 있다. Vercel에 물어보거나, 유료 요금제로 바꾸거나, 다른 곳으로 옮기는 것 가운데 고른다. 지금 사이트도 같은 처지다.

## 9. 직접 질문 켜기 (답변 시험에 합격한 뒤)

1. 답변 서버의 새 이미지를 만들어 올린다. **지금 저장소의 `Dockerfile`은 옛 서버용이다. 새 서버에 필요한 `corpus/`를 담지 않으니 그대로 올리지 않는다.**
2. `backend/README.md`의 "배포 뒤 확인"을 둘 다 통과한다. `ALLOWED_ORIGINS`에 `https://lawbot-public.vercel.app`을 넣는다.
3. `src/data/site.ts`의 `aiProviders`가 서버의 `LLM_ORDER`와 같은지 본다. 지금은 `Anthropic Claude` 하나다. `LLM_ORDER`를 비우면 Groq도 쓰므로 `claude`로 적는다. 개인정보 안내의 직접 질문 문단이 실제 동작과 맞는지도 견준다.
4. 첫 화면에 글 쓰는 칸이 생기고 광고가 없어진다. `vercel.json`에서 `"source": "/"`인 규칙을 지워 첫 화면도 우리 스크립트만 돌게 한다.
5. `PUBLIC_API_URL=https://<답변 서버> PUBLIC_ASK=beta ASK_PASSED=yes pnpm run release`로 본 뒤, 같은 세 값을 Vercel의 환경 변수(Production)에 넣고 배포한다.
6. 공개 주소에서 질문 → 답 → 근거 → 이어 묻기 → 오류 신고를 한 번 끝까지 해 본다. 사이트맵에 `/ask`가 들어가니 검색 도구에 다시 낸다.

끄려면 `PUBLIC_ASK`를 빼고 다시 배포한다. `on`이나 `beta`가 아니면 모두 꺼진 것이다.

## 되돌리는 법

| 무엇이 잘못됐나 | 되돌리기 |
|---|---|
| 새 사이트 전체를 옛 사이트로 | Vercel의 프로젝트 첫 화면 → Production Deployment → **Instant Rollback**. 무료 요금제는 **바로 앞 배포** 하나로만 되돌릴 수 있다. 되돌리면 `main`에 올려도 저절로 공개되지 않는다. 다시 풀려면 같은 자리의 Manage에서 배포를 골라 Promote한다 |
| 앞 배포가 이미 새 사이트라 옛 사이트로 못 돌아감 | Root Directory를 `web`으로 바꾸고, Deployments에서 다시 배포(Redeploy)한다. `web/`은 저장소에 그대로 있다 |
| 새 사이트의 새 판만 | 위와 같은 Instant Rollback. 또는 그 커밋을 되돌려 `main`에 올린다 |
| 문의가 도배됨 | contact-setup.md의 "남용이 생기면" |
| 광고가 말썽 | `PUBLIC_ADS=off`를 넣고 다시 배포 |
| 직접 질문의 답이 틀림 | `PUBLIC_ASK`를 빼고 다시 배포 |

옛 사이트로 되돌린 동안 새 사이트에 왔던 브라우저는 옛 화면을 다시 받는다(화면은 늘 새로 확인한다). `web/`, `frontend/`, `data/`는 새 사이트가 한 달쯤 잘 돈 뒤에 정리한다.
