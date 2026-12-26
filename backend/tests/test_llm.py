"""AI 회사별 호출(backend/core/llm.py) 테스트. 실제 API는 부르지 않는다. 실행: .venv/bin/pytest backend/tests/test_llm.py -q"""

import json
import logging

import httpx2
import pytest
import requests

from backend.core import llm
from backend.core.llm import ClaudeLLM, FallbackLLM, GroqLLM, LLMUnavailable, NotAsked, QuotaExceeded, build_llm

SCHEMA = {"type": "object", "properties": {"a": {"type": "integer"}}, "required": ["a"], "additionalProperties": False}


# ── Groq ──


def groq_reply(status=200, content='{"a": 1}', remaining="90", reset="10m0s", **headers):
    res = requests.Response()
    res.status_code = status
    res.headers.update({"x-ratelimit-remaining-requests": remaining, "x-ratelimit-reset-requests": reset, **headers})
    res._content = json.dumps({"choices": [{"message": {"content": content}}]}).encode()
    return res


@pytest.fixture
def post(monkeypatch):
    """requests.post 자리에 들어가는 가짜. post.replies에 답을 넣는다."""

    def fake(url, **kwargs):
        fake.calls.append(kwargs)
        reply = fake.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    fake.calls, fake.replies = [], []
    monkeypatch.setattr(llm.requests, "post", fake)
    return fake


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(llm.time, "monotonic", lambda: now[0])
    return now


def test_groq_sends_the_schema_and_returns_a_dict(post):
    post.replies = [groq_reply()]
    assert GroqLLM("k", "openai/gpt-oss-120b").generate_json("규칙", "질문", SCHEMA, 100) == {"a": 1}
    body = post.calls[0]["json"]
    assert body["response_format"]["type"] == "json_schema"
    assert body["response_format"]["json_schema"]["strict"] is True
    assert body["response_format"]["json_schema"]["schema"] == SCHEMA
    assert body["temperature"] == 0.2
    assert body["max_completion_tokens"] > 100
    assert [m["role"] for m in body["messages"]] == ["system", "user"]


@pytest.mark.parametrize("content", ["", '{"a": ', "[1]", None])
def test_groq_broken_json_is_a_value_error(post, content):
    post.replies = [groq_reply(content=content)]
    with pytest.raises(ValueError):
        GroqLLM("k", "m").generate_json("s", "u", SCHEMA)


def test_groq_does_not_retry_a_server_error(post):
    post.replies = [groq_reply(503)]
    with pytest.raises(LLMUnavailable):
        GroqLLM("k", "m").generate_json("s", "u", SCHEMA)
    assert len(post.calls) == 1


def test_groq_waits_no_longer_than_the_timeout(post):
    post.replies = [groq_reply()]
    GroqLLM("k", "m").generate_json("s", "u", SCHEMA, timeout=12)
    assert sum(post.calls[0]["timeout"]) == 12  # 연결 + 읽기


def test_groq_connection_failure(post):
    post.replies = [requests.ConnectionError("x")]
    with pytest.raises(LLMUnavailable):
        GroqLLM("k", "m").generate_json("s", "u", SCHEMA)


def test_groq_429_is_quota_and_waits(post, clock):
    groq = GroqLLM("k", "m")
    post.replies = [groq_reply(429, **{"retry-after": "7"}), groq_reply()]
    with pytest.raises(QuotaExceeded):
        groq.generate_json("s", "u", SCHEMA)
    with pytest.raises(QuotaExceeded):
        groq.generate_json("s", "u", SCHEMA)
    assert len(post.calls) == 1  # 기다리는 동안은 부르지 않는다
    clock[0] += 8
    assert groq.generate_json("s", "u", SCHEMA) == {"a": 1}


def test_groq_keeps_the_last_30_requests_for_others(post, clock):
    groq = GroqLLM("k", "m")
    post.replies = [groq_reply(remaining="30"), groq_reply(remaining="29", reset="1h2m3.5s"), groq_reply()]
    groq.generate_json("s", "u", SCHEMA)
    assert groq.generate_json("s", "u", SCHEMA) == {"a": 1}  # 이미 받은 답은 쓴다
    with pytest.raises(QuotaExceeded):
        groq.generate_json("s", "u", SCHEMA)
    assert len(post.calls) == 2
    clock[0] += 3724
    assert groq.generate_json("s", "u", SCHEMA) == {"a": 1}


@pytest.mark.parametrize("headers", [{"remaining": "abc"}, {"remaining": "5", "reset": "곧"}])
def test_groq_unreadable_headers_do_not_break_the_answer(post, clock, headers):
    post.replies = [groq_reply(**headers)]
    assert GroqLLM("k", "m").generate_json("s", "u", SCHEMA) == {"a": 1}


# ── Claude ──


def claude(status=200, stop_reason="end_turn", text='{"a": 1}', error=None, html=False):
    """진짜 SDK에 가짜 HTTP를 끼운다. 보낸 본문은 seen에 쌓인다."""
    seen = []

    def handle(request):
        seen.append(json.loads(request.content) | {"timeout": request.extensions["timeout"]})
        if html:
            return httpx2.Response(200, text="<html>")
        if error:
            return httpx2.Response(status, json={"type": "error", "error": error}, headers={"retry-after": "50"})
        content = [{"type": "thinking", "thinking": "", "signature": "s"}] + ([{"type": "text", "text": text}] if text else [])
        return httpx2.Response(
            status,
            json={
                "id": "msg_1",
                "type": "message",
                "role": "assistant",
                "model": "claude-opus-5-6",
                "content": content,
                "stop_reason": stop_reason,
                "stop_sequence": None,
                "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )

    model = ClaudeLLM("k", "claude-opus-5-6", http_client=httpx2.Client(transport=httpx2.MockTransport(handle)))
    return model, seen


def test_claude_sends_the_schema_without_temperature():
    model, seen = claude()
    assert model.generate_json("규칙", "질문", SCHEMA, 100) == {"a": 1}
    body = seen[0]
    assert body["model"] == "claude-opus-5-6"
    assert body["output_config"]["format"] == {"type": "json_schema", "schema": SCHEMA}
    assert body["system"] == "규칙"
    assert body["max_tokens"] > 100  # 생각하는 데 쓰는 토큰의 몫
    assert not {"temperature", "top_p", "top_k", "thinking"} & body.keys()


@pytest.mark.parametrize("stop_reason", ["refusal", "schema_enforcement_failed", "max_tokens"])
def test_claude_unfinished_answers_are_value_errors(stop_reason):
    with pytest.raises(ValueError):
        claude(stop_reason=stop_reason)[0].generate_json("s", "u", SCHEMA)


@pytest.mark.parametrize("text", ["", '{"a": ', "[1]"])
def test_claude_broken_json_is_a_value_error(text):
    with pytest.raises(ValueError):
        claude(text=text)[0].generate_json("s", "u", SCHEMA)


@pytest.mark.parametrize(
    "status, type_, message",
    [
        (429, "rate_limit_error", "Number of requests has exceeded your rate limit"),
        (402, "billing_error", "billing"),
        (400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."),
        (400, "invalid_request_error", "You have reached your specified workspace API usage limits."),
    ],
)
def test_claude_quota(status, type_, message):
    model, _ = claude(status, error={"type": type_, "message": message})
    with pytest.raises(QuotaExceeded):
        model.generate_json("s", "u", SCHEMA)


@pytest.mark.parametrize("status", [400, 401, 404, 500, 529])
def test_claude_other_errors_are_unavailable(status):
    model, seen = claude(status, error={"type": "x_error", "message": "x"})
    with pytest.raises(LLMUnavailable) as e:
        model.generate_json("s", "u", SCHEMA)
    assert not isinstance(e.value, QuotaExceeded) and len(seen) == 1


def test_claude_does_not_wait_out_a_429():
    model, seen = claude(429, error={"type": "rate_limit_error", "message": "x"})
    with pytest.raises(QuotaExceeded):
        model.generate_json("s", "u", SCHEMA)
    assert len(seen) == 1


def test_claude_waits_no_longer_than_the_timeout():
    model, seen = claude()
    model.generate_json("s", "u", SCHEMA, timeout=12)
    assert seen[0]["timeout"]["connect"] + seen[0]["timeout"]["read"] == 12


# ── 순서 ──


class Fake:
    def __init__(self, result, model="가짜", takes=0, clock=None):
        self.result, self.model, self.takes, self.clock = result, model, takes, clock
        self.calls, self.timeouts = 0, []

    def generate_json(self, system, user, schema, max_tokens=900, timeout=45):
        self.calls += 1
        self.timeouts.append(timeout)
        if self.clock:
            self.clock[0] += self.takes
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def ask(*results):
    return FallbackLLM([Fake(r) for r in results]).generate_json("s", "u", SCHEMA)


def test_fallback_uses_the_first_that_answers():
    first, second = Fake({"a": 1}), Fake({"a": 2})
    assert FallbackLLM([first, second]).generate_json("s", "u", SCHEMA) == {"a": 1}
    assert second.calls == 0
    assert ask(QuotaExceeded(), LLMUnavailable(), ValueError(), {"a": 2}) == {"a": 2}


def test_fallback_says_why_everything_failed():
    with pytest.raises(QuotaExceeded):
        ask(QuotaExceeded(), QuotaExceeded())
    with pytest.raises(ValueError):  # 누군가는 답했지만 쓸 수 없었다
        ask(QuotaExceeded(), ValueError())
    with pytest.raises(LLMUnavailable) as e:
        ask(QuotaExceeded(), LLMUnavailable())
    assert not isinstance(e.value, QuotaExceeded)


def test_any_error_moves_to_the_next_company():
    broken = claude(html=True)[0]  # 200인데 JSON이 아니다
    assert FallbackLLM([broken, Fake({"a": 2})]).generate_json("s", "u", SCHEMA) == {"a": 2}
    assert ask(AttributeError(), KeyError(), {"a": 2}) == {"a": 2}
    with pytest.raises(LLMUnavailable):
        ask(AttributeError())


def test_the_reply_names_its_model():
    reply = FallbackLLM([Fake(ValueError(), "하나"), Fake({"a": 1}, "둘")]).generate_json("s", "u", SCHEMA)
    assert reply.model == "둘"


def test_only_the_listed_models_are_asked():
    small, big = Fake({"a": 1}, "작은"), Fake({"a": 2}, "큰")
    assert FallbackLLM([small, big]).generate_json("s", "u", SCHEMA, models=("큰",)) == {"a": 2}
    with pytest.raises(LLMUnavailable):
        FallbackLLM([small]).generate_json("s", "u", SCHEMA, models=("큰",))
    assert small.calls == 0


def test_companies_share_one_deadline(clock):
    first, second, third = (Fake(LLMUnavailable(), takes=t, clock=clock) for t in (20, 21, 1))
    with pytest.raises(LLMUnavailable):
        FallbackLLM([first, second, third]).generate_json("s", "u", SCHEMA, timeout=45)
    assert (first.timeouts, second.timeouts) == ([45], [25])
    assert third.calls == 0  # 4초 남았다


def test_no_question_in_the_log(caplog):
    caplog.set_level(logging.DEBUG)
    with pytest.raises(LLMUnavailable):
        FallbackLLM([Fake(AttributeError("비밀 질문")), claude(500, error={"type": "x", "message": "x"})[0]]).generate_json(
            "비밀 규칙", "비밀 질문", SCHEMA
        )
    assert "비밀" not in caplog.text and "\\ube44" not in caplog.text


@pytest.mark.parametrize("name", ["anthropic", "httpx", "httpx2", "httpcore2"])
def test_library_loggers_are_quiet(name):
    assert logging.getLogger(name).level >= logging.WARNING


@pytest.fixture
def env(monkeypatch):
    for name in ("ANTHROPIC_API_KEY", "GROQ_API_KEY", "MISTRAL_API_KEY", "LLM_ORDER", "CLAUDE_MODEL"):
        monkeypatch.delenv(name, raising=False)
    return monkeypatch


def names(built):
    return [m.model for m in built.llms]


def test_build_order(env):
    env.setenv("ANTHROPIC_API_KEY", "a")
    env.setenv("GROQ_API_KEY", "g")
    groq = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
    assert names(build_llm()) == ["claude-sonnet-5-6", *groq]  # 비우면 비싼 모델이 쓰이지 않게
    env.setenv("LLM_ORDER", "groq, claude")
    env.setenv("CLAUDE_MODEL", "claude-haiku-5-5")
    assert names(build_llm()) == [*groq, "claude-haiku-5-5"]
    env.setenv("LLM_ORDER", "groq")
    assert names(build_llm()) == groq


def test_build_skips_companies_without_a_key(env):
    env.setenv("GROQ_API_KEY", "g")
    env.setenv("MISTRAL_API_KEY", "m")
    assert names(build_llm()) == ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
    env.delenv("GROQ_API_KEY")
    with pytest.raises(LLMUnavailable):
        build_llm().generate_json("s", "u", SCHEMA)


def test_build_refuses_an_unknown_name(env):
    env.setenv("LLM_ORDER", "mistral")
    with pytest.raises(ValueError, match="mistral"):
        build_llm()


# ── 부르지 않고 돌아선 것 ──


def test_not_asked_when_no_ai_was_called(post, clock):
    groq = GroqLLM("k", "openai/gpt-oss-120b")
    post.replies = [groq_reply(remaining="10")]
    groq.generate_json("s", "u", SCHEMA)
    for llm in (FallbackLLM([groq]), FallbackLLM([])):
        with pytest.raises(NotAsked):
            llm.generate_json("s", "u", SCHEMA)
    with pytest.raises(NotAsked):
        FallbackLLM([Fake({"a": 1})]).generate_json("s", "u", SCHEMA, timeout=1)
    assert len(post.calls) == 1


@pytest.mark.parametrize("error", [QuotaExceeded(), LLMUnavailable(), ValueError(), KeyError()])
def test_asked_when_any_ai_was_called(error):
    with pytest.raises((LLMUnavailable, ValueError)) as e:
        ask(error, NotAsked())
    assert not isinstance(e.value, NotAsked)
