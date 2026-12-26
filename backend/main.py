"""답변 서버. 실행: python -m uvicorn backend.main:app --host 0.0.0.0 --port 7860

질문, 답, 이용자의 주소를 기록에 남기지 않는다.
"""

import json
import logging
import os
import threading
from contextlib import asynccontextmanager

import anyio
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.api import ask, chat
from backend.core.llm import build_llm
from backend.law.corpus import CORPUS, load_articles
from backend.law.limits import Limits, TooMany
from backend.law.search import LawSearch, load_embedder

APP_VERSION = "0.6.0"
MAX_BODY = 16 * 1024
DAILY_CAP = 300
ANSWERS_AT_ONCE = 8  # 한꺼번에 만드는 답. 나머지는 줄을 선다


def log_level(value: str) -> int:
    """INFO보다 자세히 남기지 않는다. 라이브러리들이 DEBUG에서 주고받은 글을 적기 때문이다."""
    return max(logging.INFO, logging.getLevelNamesMapping().get(value.strip().upper(), logging.INFO))


logging.basicConfig(level=log_level(os.getenv("LOG_LEVEL", "")), format="%(asctime)s %(name)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)
# uvicorn은 요청마다 이용자의 주소를 적는다. 웹소켓 요청은 다른 로거에 적는다.
logging.getLogger("uvicorn.access").disabled = True
logging.getLogger("uvicorn.error").addFilter(lambda record: '"WebSocket' not in str(record.msg))


def open_search() -> tuple[LawSearch, str]:
    """(검색, "full" 또는 "word"). 모델이나 벡터를 쓸 수 없으면 낱말로만 찾는다."""
    try:
        embed, lock = load_embedder(), threading.Lock()

        def one_at_a_time(query: str):  # 토크나이저를 여러 스레드가 함께 쓰면 오류가 난다
            with lock:
                return embed(query)

        return LawSearch(one_at_a_time), "full"
    except Exception as e:
        logger.warning("의미 검색 없이 켭니다: %s", type(e).__name__)
        return LawSearch(None), "word"


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.search, app.state.search_mode = open_search()
    app.state.llm = build_llm()
    law_date = json.loads((CORPUS / "meta.json").read_text(encoding="utf-8"))["law_date"]
    app.state.corpus = {"articles": len(load_articles()), "law_date": law_date}
    app.state.limits = Limits(int(os.getenv("ASK_DAILY_CAP") or DAILY_CAP))
    app.state.answering = anyio.CapacityLimiter(ANSWERS_AT_ONCE)
    ask.load_sources()  # /api/article의 첫 요청이 기다리지 않게 미리 읽는다
    if not app.state.origins:
        logger.warning("ALLOWED_ORIGINS가 비어 있어 다른 주소의 화면에서는 이 서버를 부를 수 없습니다")
    logger.info("켜짐: 버전 %s, 검색 %s", APP_VERSION, app.state.search_mode)
    yield


class Guard:
    """본문이 MAX_BODY를 넘으면 413. 잡지 못한 오류는 이름만 적는다(오류 글에는 질문이 들어 있을 수 있다)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        body, more = b"", True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > MAX_BODY:
                return await JSONResponse({"detail": "보낸 글이 너무 깁니다."}, 413)(scope, receive, send)
        pending, started = [{"type": "http.request", "body": body, "more_body": False}], False

        async def replay():
            return pending.pop() if pending else await receive()

        async def watch(message):
            nonlocal started
            started = True
            await send(message)

        try:
            await self.app(scope, replay, watch)
        except Exception as e:
            logger.error("처리하지 못함: %s", type(e).__name__)
            if not started:
                await JSONResponse({"detail": "잠시 뒤에 다시 시도해 주세요."}, 500)(scope, receive, send)


def origins(value: str) -> list[str]:
    return [o.strip().rstrip("/") for o in value.split(",") if o.strip()]


def create_app(allowed: list[str]) -> FastAPI:
    app = FastAPI(title="LawBot 답변 서버", version=APP_VERSION, lifespan=lifespan)
    app.state.origins = allowed
    app.add_middleware(Guard)
    # 나중에 더한 것이 바깥이다. 413과 500에도 CORS 머리말이 붙어야 화면이 읽을 수 있다.
    app.add_middleware(CORSMiddleware, allow_origins=allowed, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])
    app.include_router(ask.router, prefix="/api")
    app.include_router(chat.router, prefix="/api")

    @app.exception_handler(TooMany)
    async def too_many(request: Request, e: TooMany):
        return JSONResponse({"detail": "잠시 뒤에 다시 물어봐 주세요.", "retry_after": e.retry_after}, 429)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, e: RequestValidationError):
        # 기본 응답은 보낸 글을 그대로 되돌려준다
        return JSONResponse({"detail": [{k: error[k] for k in ("type", "loc", "msg")} for error in e.errors()]}, 422)

    @app.get("/api/health")
    async def health(request: Request):
        state = request.app.state
        return {"status": "ok", "version": APP_VERSION, **state.corpus, "search": state.search_mode}

    @app.get("/")
    async def root():
        return {"name": "LawBot 답변 서버", "message": "화면은 https://lawbot-public.vercel.app 에 있습니다."}

    return app


app = create_app(origins(os.getenv("ALLOWED_ORIGINS", "")))
