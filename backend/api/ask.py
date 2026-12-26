"""질문에 답하는 주소와 조문을 보여 주는 주소.

질문, 답, 이용자의 주소는 로그에 남기지 않는다.
"""

import logging
import time
from functools import lru_cache

import anyio.to_thread
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.core.llm import MIN_TIMEOUT, TIMEOUT, FallbackLLM, NotAsked
from backend.law.answer import AskResult, Record, Source, Turn, answer, body
from backend.law.corpus import load_articles, load_cases
from backend.law.limits import Limits, person

logger = logging.getLogger(__name__)
router = APIRouter()

NO_LLM = FallbackLLM([])  # 늘 LLMUnavailable이라 찾은 조문만 나간다


class PastTurn(Turn):
    question: str = Field(max_length=1000)
    answer: str = Field(max_length=1000)


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    history: list[PastTurn] = Field(default=[], max_length=2)
    force: bool = False


class CountedLLM:
    """질문 하나가 처음 AI를 부를 때 서버 전체 한도에 센다. used는 한 번이라도 불렀는지."""

    def __init__(self, llm: FallbackLLM, limits: Limits):
        self._llm, self._limits, self.used = llm, limits, False

    def generate_json(self, *args, **kwargs):
        if self.used:
            return self._llm.generate_json(*args, **kwargs)
        if not self._limits.use_ai():
            raise NotAsked("서버 전체 한도")
        self.used = True
        try:
            return self._llm.generate_json(*args, **kwargs)
        except NotAsked:
            self._limits.return_ai()
            self.used = False
            raise


@lru_cache  # 켜진 동안 한 번만 남긴다
def _warn_no_address() -> None:
    logger.warning("이용자의 공인 주소를 알 수 없어 한 사람 한도를 쓰지 못합니다. backend/README.md의 확인 절차를 보세요.")


def _person(request: Request) -> str | None:
    who = person(",".join(request.headers.getlist("x-forwarded-for")), request.client.host if request.client else "")
    if who is None:
        _warn_no_address()
    return who


async def respond(request: Request, question: str, history: list[Turn], force: bool) -> AskResult:
    """세고, 답하고, 내용 없는 기록 한 줄을 남긴다. 한도를 넘은 사람이면 TooMany."""
    state, start = request.app.state, time.monotonic()
    asked = state.limits.count(_person(request), force)
    record, counted = Record(), CountedLLM(state.llm, state.limits)

    def work() -> AskResult:
        left = start + TIMEOUT - time.monotonic()  # 줄 선 시간을 뺀다
        # 낱말로만 찾으면 엉뚱한 조문이 많아 그것으로 답을 만들지 않는다
        ready = state.search_mode == "full" and left >= MIN_TIMEOUT
        return answer(question, history, force, state.search, counted if ready else NO_LLM, record, timeout=left)

    result = await anyio.to_thread.run_sync(work, limiter=state.answering)
    # AI를 부른 질문까지 돌려주면 한 사람이 서버 전체 한도를 다 쓸 수 있다
    if not counted.used:
        state.limits.refund(asked)
    logger.info(
        "종류=%s 시간=%.1f초 답=%s 확인=%s 근거=%d",
        record.kind, time.monotonic() - start, record.answered_by or "-", record.verified_by or "-", len(result.sources),
    )  # fmt: skip
    return result


@router.post("/ask")
async def ask(req: AskRequest, request: Request) -> AskResult:
    return await respond(request, req.question, req.history, req.force)


@lru_cache
def load_sources() -> dict[str, Source]:
    articles = [
        Source(id=a.id, kind="조문", title=a.title, text=body(a.text), date=a.enforce, url=a.url) for a in load_articles()
    ]
    cases = [Source(id=c.id, kind=c.kind, title=c.title, text=body(c.gist), date=c.date, url=c.url) for c in load_cases()]
    return {s.id: s for s in articles + cases}


@router.get("/article")
async def article(id: str) -> Source:
    """조문·별표·부칙·판례·해석례 하나."""
    if source := load_sources().get(id):
        return source
    raise HTTPException(404, "찾는 조문이 없습니다.")
