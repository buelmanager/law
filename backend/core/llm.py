"""정해진 JSON 모양으로 답을 받는 AI 회사별 호출.

어느 회사를 어떤 순서로 쓸지는 환경 변수 LLM_ORDER(기본 "claude,groq")로 정한다. 키가 없는 회사는 건너뛴다.
질문과 답은 로그와 오류 글에 남기지 않는다.
"""

import json
import logging
import os
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

import anthropic
import requests

logger = logging.getLogger(__name__)
# 이 라이브러리들은 DEBUG에서 보낸 글 전체를 남긴다
for _name in ("anthropic", "httpx", "httpx2", "httpcore", "httpcore2"):
    logging.getLogger(_name).setLevel(logging.WARNING)

GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
# 무료 한도가 모델마다 따로 있어 두 번째 모델을 예비로 둔다
GROQ_MODELS = ("openai/gpt-oss-120b", "openai/gpt-oss-20b")
CLAUDE_MODEL = "claude-sonnet-5-6"

# 생각하는 데 쓰는 토큰도 출력 한도에서 나가므로 답의 몫에 더한다
GROQ_REASONING_TOKENS = 512
CLAUDE_THINKING_TOKENS = 6000

# 같은 키를 쓰는 다른 서비스 몫으로 남기는 하루 요청 수
GROQ_RESERVE = 30
UNKNOWN_WAIT = 3600  # 언제 풀리는지 읽지 못했을 때 쉬는 시간(초)

TIMEOUT = 45  # 한 번 묻는 데 모든 회사를 합쳐 쓰는 시간(초)
MIN_TIMEOUT = 5  # 이보다 적게 남았으면 새로 부르지 않는다
CONNECT = 3


@dataclass(frozen=True)
class Room:
    """한 번에 실을 수 있는 양. source와 total은 글자 수."""

    source: int  # 근거 하나
    total: int  # 근거, 앞 대화, 질문을 합쳐
    articles: int  # 찾은 조문
    companions: int  # 찾은 조문과 함께 읽어야 하는 조문


GROQ_ROOM = Room(source=700, total=4500, articles=8, companions=2)  # 무료 한도가 분당 8천 토큰이다
CLAUDE_ROOM = Room(source=3000, total=14000, articles=12, companions=4)


class LLMUnavailable(RuntimeError):
    """지금 AI에게 물을 수 없다."""


class QuotaExceeded(LLMUnavailable):
    """한도나 크레딧을 다 썼다."""


class NotAsked(QuotaExceeded):
    """한도나 남은 시간 때문에 AI를 아예 부르지 않았다."""


class Reply(dict):
    """답과, 답한 모델의 이름."""

    model: str = ""


class LLM(Protocol):
    def generate_json(
        self,
        system: str,
        user: str | Callable[[Room], str],
        schema: dict,
        max_tokens: int = 900,
        timeout: float = TIMEOUT,
        models: tuple[str, ...] | None = None,
    ) -> Reply:
        """schema 모양의 답. 쓸 수 없는 답이면 ValueError, 물을 수 없으면 LLMUnavailable. models를 주면 그 안에서만 고른다.

        user가 함수면, 묻는 AI마다 그 자리(Room)에 맞춰 만든 글을 받아 쓴다.
        """


def _parse(text: str | None) -> dict:
    try:
        data = json.loads(text or "")
    except json.JSONDecodeError:
        raise ValueError("깨진 JSON") from None  # 원래 오류는 답 전문을 들고 있다
    if not isinstance(data, dict):
        raise ValueError("JSON 객체가 아님")
    return data


def _seconds(duration: str | None) -> float:
    """"1h2m3.5s", "7.66s", "2" → 초."""
    parts = re.findall(r"(\d+(?:\.\d+)?)(ms|d|h|m|s|$)", duration or "")
    scale = {"d": 86400, "h": 3600, "m": 60, "s": 1, "": 1, "ms": 0.001}
    return sum(float(n) * scale[unit] for n, unit in parts) if parts else UNKNOWN_WAIT


class GroqLLM:
    room = GROQ_ROOM

    def __init__(self, api_key: str, model: str):
        self.model = model
        self._headers = {"Authorization": f"Bearer {api_key}"}
        self._blocked_until = 0.0

    def generate_json(
        self, system: str, user: str, schema: dict, max_tokens: int = 900, timeout: float = TIMEOUT
    ) -> dict:
        if time.monotonic() < self._blocked_until:
            raise NotAsked(self.model)
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "reply", "strict": True, "schema": schema}},
            "temperature": 0.2,
            "max_completion_tokens": max_tokens + GROQ_REASONING_TOKENS,
            "reasoning_effort": "low",
            "include_reasoning": False,
        }
        try:
            response = requests.post(
                GROQ_API_URL, headers=self._headers, json=body, timeout=(CONNECT, timeout - CONNECT)
            )
        except requests.RequestException as e:
            raise LLMUnavailable(type(e).__name__) from None
        self._watch_quota(response)
        if response.status_code == 429:
            raise QuotaExceeded(self.model)
        if response.status_code == 400:  # 답이 스키마에 맞지 않을 때도 400이다
            raise ValueError("HTTP 400")
        if response.status_code != 200:
            raise LLMUnavailable(f"HTTP {response.status_code}")
        try:
            content = response.json()["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError):
            raise ValueError("답의 모양이 다름") from None
        return _parse(content)

    def _watch_quota(self, response: requests.Response) -> None:
        """하루 남은 요청 수가 GROQ_RESERVE 아래로 내려가면 다시 찰 때까지 이 모델을 쉰다."""
        headers = response.headers
        remaining = headers.get("x-ratelimit-remaining-requests", "")
        if remaining.isdigit() and int(remaining) < GROQ_RESERVE:
            wait = _seconds(headers.get("x-ratelimit-reset-requests"))
        elif response.status_code == 429:
            wait = _seconds(headers.get("retry-after"))
        else:
            return
        self._blocked_until = time.monotonic() + wait


class ClaudeLLM:
    room = CLAUDE_ROOM
    # 크레딧이 떨어지거나 스스로 건 지출 한도에 닿으면 400이 온다. 따로 구분할 코드가 없어 공식 문서에 적힌 문구로 본다.
    SPENT = ("credit balance is too low", "reached your specified")

    def __init__(self, api_key: str, model: str = CLAUDE_MODEL, http_client=None):
        self.model = model
        self._client = anthropic.Anthropic(api_key=api_key, max_retries=0, http_client=http_client)

    def generate_json(
        self, system: str, user: str, schema: dict, max_tokens: int = 900, timeout: float = TIMEOUT
    ) -> dict:
        try:
            response = self._client.messages.create(
                model=self.model,
                max_tokens=max_tokens + CLAUDE_THINKING_TOKENS,
                system=system,
                messages=[{"role": "user", "content": user}],
                timeout=anthropic.Timeout(timeout - CONNECT, connect=CONNECT),
                output_config={"effort": "medium", "format": {"type": "json_schema", "schema": schema}},
            )
        except anthropic.RateLimitError:
            raise QuotaExceeded(self.model) from None
        except anthropic.APIStatusError as e:
            if e.status_code == 402 or (e.status_code == 400 and any(s in e.message for s in self.SPENT)):
                raise QuotaExceeded(self.model) from None
            raise LLMUnavailable(f"HTTP {e.status_code}") from None
        except anthropic.APIConnectionError as e:
            raise LLMUnavailable(type(e).__name__) from None
        # refusal, max_tokens, schema_enforcement_failed 등은 답이 스키마에 맞는다는 보장이 없다
        if response.stop_reason != "end_turn":
            raise ValueError(f"stop_reason {response.stop_reason}")
        texts = [block.text for block in response.content if block.type == "text"]
        return _parse(texts[-1] if texts else None)


class FallbackLLM:
    """앞에서부터 물어 처음 받은 답을 쓴다. 어떤 오류든 다음 후보로 넘어가고, 모든 후보가 timeout을 나눠 쓴다."""

    def __init__(self, llms: list):
        self.llms = llms

    def generate_json(
        self,
        system: str,
        user: str | Callable[[Room], str],
        schema: dict,
        max_tokens: int = 900,
        timeout: float = TIMEOUT,
        models: tuple[str, ...] | None = None,
    ) -> Reply:
        deadline = time.monotonic() + timeout
        errors = []
        for llm in self.llms:
            if models is not None and llm.model not in models:
                continue
            left = deadline - time.monotonic()
            if left < MIN_TIMEOUT:
                errors.append(NotAsked("시간이 모자람"))
                break
            prompt = user(llm.room) if callable(user) else user
            try:
                reply = Reply(llm.generate_json(system, prompt, schema, max_tokens, timeout=left))
                reply.model = llm.model
                return reply
            except Exception as e:
                errors.append(e)
                logger.warning("%s 실패: %s", llm.model, type(e).__name__)  # 오류 글에는 질문이 들어 있을 수 있다
        if any(isinstance(e, ValueError) for e in errors):
            raise ValueError("쓸 수 있는 답이 없음")
        if all(isinstance(e, NotAsked) for e in errors):
            raise NotAsked("부를 수 있는 AI가 없음")
        if all(isinstance(e, QuotaExceeded) for e in errors):
            raise QuotaExceeded("모든 모델의 한도가 참")
        raise LLMUnavailable("물을 수 있는 AI가 없음")


def build_llm() -> FallbackLLM:
    llms = []
    for name in os.getenv("LLM_ORDER", "claude,groq").split(","):
        name = name.strip()
        if name == "claude":
            if key := os.getenv("ANTHROPIC_API_KEY"):
                llms.append(ClaudeLLM(key, os.getenv("CLAUDE_MODEL") or CLAUDE_MODEL))
        elif name == "groq":
            if key := os.getenv("GROQ_API_KEY"):
                llms += [GroqLLM(key, model) for model in GROQ_MODELS]
        else:
            raise ValueError(f"LLM_ORDER에 모르는 이름: {name}")
    logger.info("AI 순서: %s", [llm.model for llm in llms])
    return FallbackLLM(llms)
