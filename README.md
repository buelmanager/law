---
title: Korean Law Chatbot
emoji: ⚖️
colorFrom: blue
colorTo: purple
sdk: docker
pinned: false
---

# LawBot

겪은 상황을 고르면 지금 할 일과 기한을 법 조문과 함께 알려 주는 생활법률 정보 사이트. 노동, 임대차, 소비자, 교통사고를 다룬다.

일반적인 법률 정보이며 법률 자문이 아니다. 변호사가 검토하지 않은 정보다.

## 무엇이 있나

| 화면 | 내용 |
|---|---|
| 상황별 안내 20개 | 질문 두세 개에 답하면 할 일, 기한, 물어볼 곳을 보여 준다. AI를 쓰지 않는다. |
| 법률 사연 80개, 블로그 17개 | 글마다 주소가 있고, 맞는 안내로 이어진다. |
| 문의 | 운영자의 텔레그램 방으로 간다. |
| 직접 질문 | 검색으로 찾은 조문만 근거로 AI가 답한다. **답변 시험에 합격할 때까지 꺼 둔다.** |

법에 관한 문장에는 근거가 붙어 있고, 누르면 조문 원문과 인용한 구절이 열린다. 인용 구절이 조문에 글자 그대로 없으면 빌드가 멈춘다.

## 구조

```
corpus/      시행 중인 조문 2,142개, 판례·해석례 73개, 검색 벡터 (화면과 서버가 함께 쓴다)
site/        화면. Astro 정적 사이트와 문의 함수 (Vercel)
backend/     답변 서버. FastAPI (직접 질문을 켤 때만 쓴다)
tools/       조문을 받아 대조하는 도구, 벡터 만들기, 검색과 답변 시험
web/, frontend/, data/   옛 사이트. 새 사이트를 공개한 뒤 정리한다
```

직접 질문은 이렇게 답한다: 질문에서 번호를 가린다 → 네 분야의 법률 질문인지 거른다 → 낱말과 의미로 조문을 찾는다 → AI가 찾은 조문만으로 쓴다 → 인용이 조문에 있는지 글자로 확인하고, 뜻이 맞는지 AI로 한 번 더 확인한다 → 통과한 문장만 내보낸다.

## 돌려 보기

화면(Node 22.23.4 이상, pnpm):

```bash
cd site
pnpm install
pnpm dev                        # 직접 질문까지 보려면 PUBLIC_ASK=on pnpm dev
pnpm check                      # 타입, 시험, 빌드, 화면 검사. 이 컴퓨터의 Chrome을 쓴다
```

답변 서버(Python 3.11 이상, 저장소 맨 위에서):

```bash
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest
.venv/bin/python -m uvicorn backend.main:app --port 7860
```

공개 저장소의 `main`에 올리면 Vercel이 `site/vercel.json`대로 만들어 https://lawbot-public.vercel.app 에 공개한다.

환경 변수의 이름은 `.env.example`에 있다. 키는 `.env`에만 두고 문서나 코드에 적지 않는다.

## 더 볼 곳

- 공개 순서와 되돌리는 법: [site/docs/release.md](site/docs/release.md)
- 문의를 텔레그램으로 받기: [site/docs/contact-setup.md](site/docs/contact-setup.md)
- 조문 자료의 출처와 대조 결과: [corpus/README.md](corpus/README.md)
- 답변 서버: [backend/README.md](backend/README.md)
- 검색 시험 결과: [tools/eval/RESULTS.md](tools/eval/RESULTS.md)

조문의 출처는 법제처 국가법령정보센터(https://www.law.go.kr)다.
