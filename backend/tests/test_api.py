"""주소별 모양, 호출 제한, 기록(backend/main.py, backend/api, backend/law/limits.py) 테스트.

AI와 임베딩 모델은 가짜다. 실행: .venv/bin/pytest backend/tests/test_api.py -q
"""

import json
import logging
import re
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.api import ask as ask_module
from backend.api import chat as chat_module
from backend.core.llm import GROQ_ROOM, FallbackLLM, NotAsked, QuotaExceeded
from backend.law.answer import DISCLAIMER, AskResult, Cite, Sentence, Source
from backend.law.corpus import load_articles, load_cases
from backend.law.limits import Limits, TooMany, person
from backend.law.search import LawSearch, StaleVectors

Q = "퇴직금은 언제까지 줘야 하나요?"
ART9 = "근로자퇴직급여 보장법 제9조"
GOOD = "퇴직한 날부터 14일이 지났다면, 법은 그 전에 퇴직금을 지급하도록 정합니다."
QUOTE = "지급사유가 발생한 날부터 14일 이내에 퇴직금을 지급하여야 한다"
ORIGIN = "https://lawbot.example"
WEB = Path(__file__).resolve().parents[2] / "web"


class FakeLLM:
    """질문에 실린 제9조를 인용해 답하고, 확인에는 모두 맞다고 한다."""

    model, room = "openai/gpt-oss-120b", GROQ_ROOM

    def __init__(self):
        self.calls, self.error, self.kind = [], None, "answer"

    def generate_json(self, system, user, schema, max_tokens=900, timeout=45):
        self.calls.append(user)
        if self.error:
            raise self.error
        if "checks" in schema["properties"]:
            return {"checks": [{"n": n, "supported": "yes", "misleading": "no", "personal": "no"} for n in range(1, 11)]}
        empty = {"kind": self.kind, "conclusion": [], "steps": [], "notes": []}
        found = re.search(rf"\[(S\d+)\] {ART9}\(", user)
        if self.kind != "answer" or not found:
            return empty
        sentence = {"text": GOOD, "cites": [{"source_id": found[1], "quote": QUOTE}]}
        safe = [
            {"text": "날짜와 있었던 일을 순서대로 적어 두세요.", "cites": []},
            {"text": "직장 문제는 고용노동부 상담전화 1350에 물어볼 수 있습니다.", "cites": []},
        ]
        return empty | {"conclusion": [sentence], "steps": safe}


@pytest.fixture(scope="module")
def words():
    return LawSearch(None)


@pytest.fixture
def llm():
    return FakeLLM()


@pytest.fixture
def clock():
    return [1000.0]


@pytest.fixture
def client(monkeypatch, words, llm, clock):
    monkeypatch.setattr(main, "open_search", lambda: (words, "full"))
    monkeypatch.setattr(main, "build_llm", lambda: FallbackLLM([llm]))
    with TestClient(main.app, raise_server_exceptions=False) as c:
        main.app.state.limits = Limits(300, lambda: clock[0])
        yield c


def ask(client, question=Q, ip="1.1.1.1", **body):
    return client.post("/api/ask", json={"question": question} | body, headers={"X-Forwarded-For": ip})


def chat(client, message=Q, ip="1.1.1.1", **body):
    return client.post("/api/chat", json={"message": message} | body, headers={"X-Forwarded-For": ip})


# ── 모양 ──


def test_ask_answers(client):
    res = ask(client)
    assert res.status_code == 200
    data = res.json()
    assert set(data) == {"kind", "conclusion", "steps", "notes", "sources", "options", "disclaimer"}
    assert data["kind"] == "answer"
    assert data["conclusion"][0]["text"] == GOOD
    assert data["conclusion"][0]["cites"][0]["source_id"] == ART9
    assert data["sources"][0]["id"] == ART9
    assert data["sources"][0]["proviso"].startswith("다만") and data["sources"][0]["scope"] == ""


def test_ask_passes_history_and_force(client, llm):
    turn = {"question": "수습도 되나요", "answer": "앞에서 한 답입니다"}
    assert ask(client, history=[turn], force=True).json()["kind"] == "answer"
    assert "수습도 되나요" in llm.calls[0] and "앞에서 한 답입니다" in llm.calls[0]
    assert "사용자가 안내를 보고도 답을 원했다" in llm.calls[0]


@pytest.mark.parametrize(
    "body",
    [
        {"question": ""},
        {"question": "가" * 501},
        {"question": Q, "history": [{"question": "가", "answer": "나"}] * 3},
        {"question": Q, "history": [{"question": "가" * 1001, "answer": "나"}]},
        {"question": Q, "history": [{"question": "가", "answer": "나" * 1001}]},
        {},
    ],
)
def test_ask_rejects_bad_input_without_calling_the_ai(client, llm, body):
    assert client.post("/api/ask", json=body).status_code == 422
    assert not llm.calls


def test_ask_accepts_the_longest_input(client):
    turn = {"question": "가" * 1000, "answer": "나" * 1000}
    body = {"question": "가" * 500, "history": [turn, turn], "force": False}
    raw = json.dumps(body, ensure_ascii=False).encode()  # 브라우저가 보내는 꼴
    assert client.post("/api/ask", content=raw, headers={"Content-Type": "application/json"}).status_code == 200


def test_rejected_input_is_not_echoed(client):
    res = client.post("/api/ask", content=b'{"question": "\\ud800' + b"x" * 600 + b'"}', headers={"Content-Type": "application/json"})
    assert res.status_code == 422
    assert "xxx" not in res.text


@pytest.mark.parametrize("path", ["/api/ask", "/api/chat"])
@pytest.mark.parametrize("chunked", [False, True])
def test_large_body_is_413(client, llm, path, chunked):
    body = json.dumps({"question": Q, "message": Q, "x": "a" * 16384}).encode()
    content = iter([body[:9000], body[9000:]]) if chunked else body
    assert client.post(path, content=content, headers={"Content-Type": "application/json"}).status_code == 413
    assert not llm.calls


@pytest.mark.parametrize(
    "id, kind",
    [
        ("근로기준법 제26조", "조문"),
        ("근로기준법 시행령 별표 1", "조문"),
        ("근로기준법 부칙 제20520호", "조문"),
        ("판례 2017다226629", "판례"),
        ("해석례 11-0448", "해석례"),
    ],
)
def test_article(client, id, kind):
    data = client.get("/api/article", params={"id": id}).json()
    assert set(data) == {"id", "kind", "title", "text", "date", "url", "proviso", "delegated", "scope"}
    assert (data["id"], data["kind"]) == (id, kind)
    assert data["text"] and data["title"] and data["url"].startswith("https://www.law.go.kr/")


def test_article_not_found(client):
    assert client.get("/api/article", params={"id": "근로기준법 제9999조"}).status_code == 404


def test_health(client):
    data = client.get("/api/health").json()
    assert data == {
        "status": "ok",
        "version": main.APP_VERSION,
        "articles": len(load_articles()),
        "law_date": "2026-12-25",
        "search": "full",
    }


def test_root_tells_where_the_site_is(client):
    data = client.get("/").json()
    assert data["name"] and "https://" in data["message"]


@pytest.mark.parametrize("path", ["/api/search", "/api/download/laws", "/api/download/laws.json"])
def test_removed_paths(client, path):
    assert client.get(path).status_code == 404
    assert client.post(path, json={"query": Q}).status_code == 404


# ── 켜기 ──


def unit(query):
    return np.eye(1, 768, dtype="float32")[0]


def test_search_is_full_when_everything_loads(monkeypatch):
    monkeypatch.setattr(main, "load_embedder", lambda: unit)
    search, mode = main.open_search()
    assert mode == "full"
    assert search.articles(Q, 3)


@pytest.mark.parametrize("error", [StaleVectors("벡터"), zipfile.BadZipFile("깨짐"), OSError("모델 없음"), RuntimeError("메모리")])
def test_starts_with_words_only_when_loading_fails(monkeypatch, caplog, llm, error):
    def broken():
        raise error

    monkeypatch.setattr(main, "load_embedder", broken)
    monkeypatch.setattr(main, "build_llm", lambda: FallbackLLM([llm]))
    with caplog.at_level(logging.INFO), TestClient(main.app) as c:
        assert c.get("/api/health").json()["search"] == "word"
        found, old = ask(c).json(), chat(c).json()
    # 낱말 검색은 합격선에 못 미쳐서 답을 만들지 않고 조문만 보인다
    assert found["kind"] == "limited" and found["sources"]
    assert old["sources"] and "지금은 답을 만들 수 없습니다" in old["answer"]
    assert not llm.calls
    assert type(error).__name__ in caplog.text


def test_starts_without_any_ai_key(monkeypatch, words):
    for name in ("ANTHROPIC_API_KEY", "GROQ_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(main, "open_search", lambda: (words, "word"))
    with TestClient(main.app) as c:
        data = ask(c).json()
    assert data["kind"] == "limited" and data["sources"]


@pytest.mark.parametrize("value, level", [("", 20), ("INFO", 20), ("warning", 30), ("DEBUG", 20), ("NOTSET", 20), ("이상한값", 20)])
def test_log_level_never_below_info(value, level):
    assert main.log_level(value) == level


# ── 호출 제한 ──


def test_sixth_in_a_minute_is_429(client, clock):
    assert [ask(client).status_code for _ in range(5)] == [200] * 5
    res = ask(client)
    assert res.status_code == 429
    assert res.json() == {"detail": "잠시 뒤에 다시 물어봐 주세요.", "retry_after": 60}
    clock[0] += 60
    assert ask(client).status_code == 200


def test_twenty_first_in_a_day_is_429(client, clock):
    for _ in range(20):
        assert ask(client).status_code == 200
        clock[0] += 60
    res = ask(client)
    assert res.status_code == 429
    assert res.json()["retry_after"] == 86400 - 20 * 60
    clock[0] += res.json()["retry_after"]
    assert ask(client).status_code == 200


def test_fourth_force_in_a_day_is_429(client, clock):
    for _ in range(3):
        assert ask(client, force=True).status_code == 200
        clock[0] += 60
    assert ask(client, force=True).status_code == 429
    assert ask(client).status_code == 200


def test_chat_shares_the_limit(client):
    for _ in range(3):
        ask(client)
    assert [chat(client).status_code for _ in range(3)] == [200, 200, 429]


@pytest.mark.parametrize(
    "forwarded, peer, expected",
    [
        ("1.1.1.1", "10.0.0.1", "1.1.1.1"),
        ("9.9.9.9, 1.1.1.1", "10.0.0.1", "1.1.1.1"),  # 앞은 지어낼 수 있다
        ("9.9.9.9, 1.1.1.1, 10.1.2.3, 192.168.0.1", "10.0.0.1", "1.1.1.1"),  # 끝에 프록시의 내부 주소
        ("1.1.1.1:5678", "10.0.0.1", "1.1.1.1"),
        ("[2606:4700:1:2:3:4:5:6]:5678", "10.0.0.1", "2606:4700:1:2::/64"),
        ("2606:4700:1:2:ffff::9", "10.0.0.1", "2606:4700:1:2::/64"),
        ("::ffff:1.1.1.1", "10.0.0.1", "1.1.1.1"),
        ("1.1.1.1, unknown, , 이상한 값", "10.0.0.1", "1.1.1.1"),
        ("10.1.2.3", "8.8.8.8", None),  # 머리말이 있으면 연결 주소는 프록시다
        ("unknown", "8.8.8.8", None),
        ("", "8.8.8.8", "8.8.8.8"),
        ("", "10.0.0.1", None),
        ("", "", None),
    ],
)
def test_person(forwarded, peer, expected):
    assert person(forwarded, peer) == expected


def test_forged_addresses_do_not_help(client):
    codes = [ask(client, ip=f"9.9.9.{n}, 1.1.1.1:{n + 1000}, 10.0.0.{n}").status_code for n in range(6)]
    assert codes == [200] * 5 + [429]
    assert ask(client, ip="1.1.1.1, 2.2.2.2").status_code == 200


def test_different_people_behind_an_inner_proxy(client):
    assert [ask(client, ip=f"1.1.1.{n}, 10.1.2.3").status_code for n in range(1, 8)] == [200] * 7


def test_last_of_several_header_lines(client):
    headers = [("X-Forwarded-For", "9.9.9.9"), ("X-Forwarded-For", "1.1.1.1")]
    for _ in range(5):
        client.post("/api/ask", json={"question": Q}, headers=headers)
    assert ask(client, ip="1.1.1.1").status_code == 429


def test_without_a_public_address_only_the_server_limit_applies(client, caplog):
    ask_module._warn_no_address.cache_clear()
    main.app.state.limits = Limits(7)
    with caplog.at_level(logging.INFO):
        kinds = [ask(client, ip="10.1.2.3", force=True).json()["kind"] for _ in range(8)]
    assert kinds == ["answer"] * 7 + ["limited"]
    warnings = [r.getMessage() for r in caplog.records if r.name == "backend.api.ask" and r.levelno == logging.WARNING]
    assert len(warnings) == 1 and "10.1" not in warnings[0]


def test_limits_are_counted_before_answering(client, llm):
    for _ in range(5):
        ask(client)
    before = len(llm.calls)
    ask(client)
    assert len(llm.calls) == before


def test_server_wide_cap_returns_articles_without_the_ai(client, llm, clock):
    main.app.state.limits = Limits(2, lambda: clock[0])
    assert ask(client, ip="1.1.1.1").json()["kind"] == "answer"
    assert ask(client, ip="1.1.1.2").json()["kind"] == "answer"
    before = len(llm.calls)
    res = ask(client, ip="1.1.1.3")
    assert res.status_code == 200
    assert res.json()["kind"] == "limited" and res.json()["sources"]
    assert len(llm.calls) == before
    clock[0] += 86400
    assert ask(client, ip="1.1.1.3").json()["kind"] == "answer"


def test_cap_comes_from_the_environment(monkeypatch, words, llm):
    monkeypatch.setenv("ASK_DAILY_CAP", "1")
    monkeypatch.setattr(main, "open_search", lambda: (words, "full"))
    monkeypatch.setattr(main, "build_llm", lambda: FallbackLLM([llm]))
    with TestClient(main.app) as c:
        assert [ask(c).json()["kind"] for _ in range(2)] == ["answer", "limited"]


def test_addresses_are_kept_only_as_salted_hashes(clock):
    a, b = Limits(300, lambda: clock[0]), Limits(300, lambda: clock[0])
    a.count("8.8.4.77", False)
    b.count("8.8.4.77", False)
    assert "8.8.4.77" not in repr(vars(a))
    assert set(a._asked) != set(b._asked)


def test_questions_without_the_ai_do_not_use_the_server_limit(client, clock):
    main.app.state.limits = Limits(1, lambda: clock[0])
    for _ in range(3):
        assert ask(client, "오늘 저녁 뭐 먹지?").json()["kind"] == "off_topic"
        assert ask(client, " ", ip="1.1.1.2").json()["kind"] == "clarify"
    assert ask(client, ip="1.1.1.3").json()["kind"] == "answer"


def test_an_answer_uses_the_server_limit_once(client, llm, clock):
    main.app.state.limits = Limits(2, lambda: clock[0])
    assert [ask(client).json()["kind"] for _ in range(3)] == ["answer", "answer", "limited"]
    assert len(llm.calls) == 4  # 답 하나에 만들기와 확인


def use_up_a_day(client, clock, kind, force=False):
    """1분에 한 번씩, 429가 나올 때까지 답을 받은 횟수."""
    for n in range(30):
        res = ask(client, force=force)
        if res.status_code == 429:
            return n
        assert res.json()["kind"] == kind
        clock[0] += 60
    return n


def test_questions_that_never_reached_the_ai_are_given_back(client, llm, clock):
    llm.error = NotAsked("쉬는 중")
    for _ in range(5):
        assert ask(client, force=True).json()["kind"] == "limited"
    assert ask(client).status_code == 429  # 분당 횟수는 그대로다
    assert not main.app.state.limits._answers  # 전체 한도도 쓰지 않았다
    llm.error = None
    clock[0] += 60
    assert use_up_a_day(client, clock, "answer", force=True) == 3
    assert use_up_a_day(client, clock, "answer") == 17


@pytest.mark.parametrize("error", [QuotaExceeded("x"), RuntimeError("x")])
def test_limited_answers_that_used_the_ai_still_count(client, llm, clock, error):
    llm.error = error
    assert use_up_a_day(client, clock, "limited", force=True) == 3
    assert use_up_a_day(client, clock, "limited") == 17
    assert len(main.app.state.limits._answers) == 20  # 한 사람이 전체 300회를 쓸 수 없다


def test_an_answer_that_could_not_be_verified_counts(client, llm, clock, monkeypatch):
    real = FakeLLM.generate_json

    def no_check(self, system, user, schema, *args, **kwargs):
        if "checks" in schema["properties"]:
            raise NotAsked("쉬는 중")
        return real(self, system, user, schema, *args, **kwargs)

    monkeypatch.setattr(FakeLLM, "generate_json", no_check)
    assert use_up_a_day(client, clock, "limited") == 20


def test_word_mode_and_the_server_limit_give_the_day_back(client, clock):
    main.app.state.limits = Limits(0, lambda: clock[0])
    assert use_up_a_day(client, clock, "limited") == 29
    main.app.state.limits = Limits(300, lambda: clock[0])
    main.app.state.search_mode = "word"
    assert use_up_a_day(client, clock, "limited") == 29


@pytest.mark.parametrize("question, kind", [("오늘 저녁 뭐 먹지?", "off_topic"), ("돈을 못 받았어요", "clarify")])
def test_questions_answered_without_the_ai_give_the_day_back(client, clock, question, kind):
    for _ in range(25):
        assert ask(client, question).json()["kind"] == kind
        clock[0] += 60
    for _ in range(5):
        ask(client, question)
    assert ask(client, question).status_code == 429  # 분당 횟수는 센다
    clock[0] += 60
    assert use_up_a_day(client, clock, "answer") == 20


def test_kinds_chosen_by_the_ai_still_count(client, llm, clock):
    llm.kind = "off_topic"
    assert use_up_a_day(client, clock, "off_topic") == 20


@pytest.mark.parametrize("address", ["1.1.{n}.1", "10.1.2.3"])  # 주소를 바꿔 가며, 또는 주소 없이
def test_server_wide_limit_per_minute(client, llm, clock, address):
    kinds = [ask(client, ip=address.format(n=n)).json()["kind"] for n in range(25)]
    assert kinds == ["answer"] * 20 + ["limited"] * 5
    assert len(llm.calls) == 40
    assert ask(client, ip="2.2.2.2").json()["sources"]
    clock[0] += 60
    assert ask(client, ip="2.2.2.2").json()["kind"] == "answer"


def test_old_addresses_are_forgotten(clock):
    limits = Limits(300, lambda: clock[0])
    for n in range(50):
        limits.count(f"10.0.0.{n}", False)
    clock[0] += 86400
    limits.count("10.0.1.1", False)
    assert len(limits._asked) == 1


def test_refused_calls_are_not_counted(clock):
    limits = Limits(300, lambda: clock[0])
    for _ in range(5):
        limits.count("a", False)
    for _ in range(100):
        with pytest.raises(TooMany):
            limits.count("a", False)
    clock[0] += 60
    limits.count("a", False)


# ── 몰릴 때 ──


class SlowLLM(FakeLLM):
    def __init__(self):
        super().__init__()
        self.now = self.most = 0
        self.lock = threading.Lock()

    def generate_json(self, *args, **kwargs):
        with self.lock:
            self.now += 1
            self.most = max(self.most, self.now)
        time.sleep(0.3)
        with self.lock:
            self.now -= 1
        return super().generate_json(*args, **kwargs)


def test_only_a_few_answers_at_once_and_articles_do_not_wait(client):
    slow = SlowLLM()
    main.app.state.llm = FallbackLLM([slow])
    with ThreadPoolExecutor(60) as pool:
        answers = [pool.submit(ask, client, ip=f"1.1.2.{n}") for n in range(50)]
        time.sleep(0.5)
        began = time.monotonic()
        assert client.get("/api/article", params={"id": "근로기준법 제26조"}).status_code == 200
        assert time.monotonic() - began < 1.5
        assert sum(a.done() for a in answers) < 50
        assert all(a.result().status_code == 200 for a in answers)
    assert slow.most <= main.ANSWERS_AT_ONCE


def test_waiting_in_line_counts_toward_the_time_limit(client, llm, monkeypatch):
    seen = []
    real = ask_module.answer
    monkeypatch.setattr(ask_module, "answer", lambda *a, timeout, **k: seen.append(timeout) or real(*a, timeout=timeout, **k))
    monkeypatch.setattr(ask_module, "TIMEOUT", 6.0)
    monkeypatch.setattr(main, "ANSWERS_AT_ONCE", 1)
    slow = SlowLLM()
    with TestClient(main.app) as c, ThreadPoolExecutor(8) as pool:
        main.app.state.llm = FallbackLLM([slow])
        results = [f.result().json() for f in [pool.submit(ask, c, ip=f"1.1.3.{n}") for n in range(5)]]
    assert slow.most == 1
    assert max(seen) > 5 and min(seen) < 5
    late = [r for r in results if r["kind"] == "limited"]
    assert late and all(r["sources"] for r in late)


# ── 기록 ──


def test_nothing_private_is_logged(client, llm, caplog):
    secret, ip = "비밀스러운 퇴직금 질문입니다", "8.8.4.77"
    with caplog.at_level(logging.DEBUG):
        ask(client, secret, ip=ip, history=[{"question": secret, "answer": secret}])
        chat(client, f"[노동법 관련 질문] {secret}", ip=ip, conversation_id="대화번호")
        ask(client, secret * 100, ip=ip)
        client.get("/api/article", params={"id": secret})
        llm.error = QuotaExceeded(secret)
        ask(client, secret, ip=ip)
        llm.error = RuntimeError(secret)
        ask(client, secret, ip=ip)
    ours = "\n".join(r.getMessage() + str(r.exc_info or "") for r in caplog.records if r.name != "httpx2")
    for word in ("비밀", "퇴직", "14일", ip, "대화번호"):
        assert word not in ours
    lines = [r.getMessage() for r in caplog.records if r.name == "backend.api.ask"]
    assert len(lines) == 4
    assert re.fullmatch(r"종류=answer 시간=\d+\.\d초 답=openai/gpt-oss-120b 확인=openai/gpt-oss-120b 근거=1", lines[0])


def test_unexpected_errors_are_logged_by_name_only(client, monkeypatch, caplog):
    def broken(*args, **kwargs):
        raise KeyError("비밀스러운 질문")

    monkeypatch.setattr("backend.api.ask.answer", broken)
    with caplog.at_level(logging.DEBUG):
        res = client.post("/api/ask", json={"question": Q}, headers={"Origin": "x"})
    assert res.status_code == 500
    assert "비밀" not in res.text + caplog.text
    assert "KeyError" in caplog.text


def test_uvicorn_does_not_log_addresses():
    assert logging.getLogger("uvicorn.access").disabled
    log = logging.getLogger("uvicorn.error")
    line = log.makeRecord(log.name, logging.INFO, "", 0, '%s - "WebSocket %s" 403', ("203.0.113.7:1", "/x"), None)
    start = log.makeRecord(log.name, logging.INFO, "", 0, "Application startup complete.", (), None)
    assert not log.filter(line) and log.filter(start)


# ── CORS ──


def test_cors_follows_the_setting():
    assert main.origins(f" {ORIGIN}/ , https://b.example") == [ORIGIN, "https://b.example"]
    assert main.origins("") == []


def test_warns_when_no_screen_is_allowed(words, llm, monkeypatch, caplog):
    monkeypatch.setattr(main, "open_search", lambda: (words, "full"))
    monkeypatch.setattr(main, "build_llm", lambda: FallbackLLM([llm]))
    for allowed, warned in (([], True), ([ORIGIN], False)):
        caplog.clear()
        with TestClient(main.create_app(allowed)):
            pass
        assert ("ALLOWED_ORIGINS" in caplog.text) == warned


def test_cors_allows_only_listed_origins(client):
    def allowed(origin):
        headers = {"Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"}
        return client.options("/api/ask", headers=headers).headers.get("access-control-allow-origin")

    assert allowed("http://localhost:3000") is None
    assert allowed("https://evil.example") is None


def test_cors_headers_also_on_errors(words, llm, monkeypatch):
    app = main.create_app([ORIGIN])
    monkeypatch.setattr(main, "open_search", lambda: (words, "full"))
    monkeypatch.setattr(main, "build_llm", lambda: FallbackLLM([llm]))
    with TestClient(app) as c:
        large = c.post("/api/ask", json={"question": "가" * 9000}, headers={"Origin": ORIGIN})
        for _ in range(6):
            many = c.post("/api/ask", json={"question": Q}, headers={"Origin": ORIGIN, "X-Forwarded-For": "1.1.1.1"})
    assert (large.status_code, many.status_code) == (413, 429)
    assert large.headers["access-control-allow-origin"] == many.headers["access-control-allow-origin"] == ORIGIN


# ── 옛 화면 ──


def test_chat_keeps_the_old_shape(client, llm):
    data = chat(client, f"[노동법 관련 질문] {Q}", conversation_id="abc").json()
    assert set(data) == {"conversation_id", "answer", "sources", "disclaimer"}
    assert data["conversation_id"] == "abc" and data["disclaimer"] == DISCLAIMER
    assert data["sources"] == ["근로자퇴직급여보장법 제9조"]
    assert "관련 질문" not in llm.calls[0]
    first, steps, notes, basis = data["answer"].split("\n\n")
    assert first == GOOD
    assert steps.startswith("지금 할 일\n1. 날짜와") and "\n2. 직장 문제는" in steps
    assert notes.startswith("함께 알아 둘 점\n") and "다만, 특별한 사정이 있는 경우" in notes
    assert basis == f"근거: {ART9}"


def test_chat_without_a_conversation_id(client):
    first, second = (chat(client, conversation_id=None).json()["conversation_id"] for _ in range(2))
    assert first and first != second


def test_chat_says_when_the_question_was_cut(client):
    long = chat(client, Q + " 가나다" * 200).json()["answer"]
    assert "500자" in long
    assert "500자" not in chat(client, f"[소비자보호법 관련 질문] {Q}").json()["answer"]


@pytest.mark.parametrize("kind", ["not_found", "clarify", "off_topic", "out_of_area"])
def test_chat_failures_are_readable(client, llm, kind):
    llm.kind = kind
    data = chat(client).json()
    ruling = next(c for c in load_cases() if c.kind == "판례").gist[:30]
    assert "오류" not in data["answer"] and "주문" not in data["answer"] and ruling not in data["answer"]
    assert all(number in data["answer"] for number in ("1350", "132", "1372"))
    assert len(data["answer"]) < 400
    assert not any(s.startswith(("판례", "법령해석례")) for s in data["sources"])


def test_chat_when_the_ai_is_down(client, llm):
    llm.error = QuotaExceeded("x")
    data = chat(client).json()
    assert "오류" not in data["answer"] and "1350" in data["answer"] and data["sources"]


def test_chat_shows_the_exception_and_the_scope():
    """확인하는 AI에게 화면에 함께 보인다고 알리는 것이다. 옛 화면에도 보여야 한다."""
    source = Source(id="근로기준법 제46조", kind="조문", title="", text="", date="", url="", proviso="다만, 예외", scope="4명 이하는 제외")
    text = chat_module.to_text(AskResult(kind="answer", conclusion=[Sentence(text="가")], sources=[source]))
    assert "- 근로기준법 제46조의 예외: 다만, 예외" in text and "- 4명 이하는 제외" in text


def test_chat_has_no_angle_brackets():
    source = Source(id="근로기준법 제1조", kind="조문", title="<b>", text="", date="", url="", proviso="다만, <img src=x> 때")
    sentence = Sentence(text="<script>가</script>", cites=[Cite(source_id=source.id, quote="")])
    text = chat_module.to_text(AskResult(kind="answer", conclusion=[sentence], steps=[sentence], sources=[source]))
    assert "<" not in text and ">" not in text


def test_old_screen_can_link_every_source():
    """web/script.js와 chat.js의 getSourceUrl 규칙: LAW_URLS의 이름을 담고 있거나, 이름 전체가 법제처 주소가 된다."""
    for name in ("script.js", "chat.js"):
        code = (WEB / name).read_text(encoding="utf-8")
        table = code[code.index("const LAW_URLS") :]
        known = re.findall(r'^\s*[\'"]([^\'"]+)[\'"]\s*:', table[: table.index("};")], re.M)
        assert "근로기준법" in known
        laws = {a.law for a in load_articles()}
        for a in load_articles():
            label = chat_module.old_name(a.id)
            assert any(k in label for k in known) and label.endswith(a.article) or label in laws, a.id
    names = [chat_module.old_name(c.id) for c in load_cases()]
    assert all(re.fullmatch(r"판례 \d+[가-힣]+\d+|법령해석례 \d\d-\d{4}", n) for n in names)
