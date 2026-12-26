"""실제 비교 스크립트(tools/eval/run_answers.py) 테스트. 실제 AI는 부르지 않는다. 실행: .venv/bin/pytest backend/tests/test_run_answers.py -q"""

import json
import re
from functools import partial

import httpx2
import pytest
import requests

from backend.core import llm as llm_module
from backend.core.llm import CLAUDE_ROOM, GROQ_ROOM, FallbackLLM
from backend.law.answer import VERIFY_MODELS, AskResult, Source, _check_cite, _check_sentence
from backend.law.search import LawSearch
from tools.eval import run_answers
from tools.eval.run_answers import Meter, MeteredClaude, MeteredGroq, Stop, load_risky, pick, run_questions, run_risky

SCHEMA = {"type": "object", "properties": {}, "required": [], "additionalProperties": False}
HAIKU, SONNET, OPUS, GROQ = "claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6", "openai/gpt-oss-120b"
PAIR = f"{HAIKU}+{SONNET}"  # haiku가 쓰고 sonnet이 확인


def claude(meter, model=OPUS, tokens=(1000, 100), status=200, text='{"a": 1}'):
    def handle(request):
        body = {
            "id": "m", "type": "message", "role": "assistant", "model": model, "stop_reason": "end_turn", "stop_sequence": None,
            "content": [{"type": "text", "text": text}], "usage": {"input_tokens": tokens[0], "output_tokens": tokens[1]},
        }  # fmt: skip
        return httpx2.Response(status, json=body if status == 200 else {"type": "error", "error": {"type": "x", "message": "x"}})

    return MeteredClaude("k", model, meter, transport=httpx2.MockTransport(handle))


def test_claude_usage_is_counted():
    meter = Meter(3, 66)
    assert claude(meter).generate_json("규칙", "질문", SCHEMA) == {"a": 1}
    assert (meter.calls, meter.input, meter.output) == (1, 1000, 100)
    assert meter.usd == pytest.approx(1000 * 4 / 1e6 + 100 * 20 / 1e6)


def test_stops_before_the_money_runs_out():
    meter = Meter(0.2, 66)
    llm = FallbackLLM([claude(meter, tokens=(10000, 3000))])
    with pytest.raises(Stop):
        for _ in range(100):
            llm.generate_json("규칙", "질문", SCHEMA)
    assert 0 < meter.calls < 3 and meter.usd <= 0.2


def test_a_call_without_a_bill_counts_as_the_worst_case():
    meter = Meter(3, 66)

    def lost(request):
        raise httpx2.ReadTimeout("x")

    llm = MeteredClaude("k", OPUS, meter, transport=httpx2.MockTransport(lost))
    with pytest.raises(llm_module.LLMUnavailable):
        llm.generate_json("규칙", "질문", SCHEMA)
    assert meter.usd > 0.1


def test_refused_claude_calls_cost_nothing():
    meter = Meter(3, 66)
    with pytest.raises(llm_module.LLMUnavailable):
        claude(meter, status=500).generate_json("규칙", "질문", SCHEMA)
    assert (meter.calls, meter.usd) == (1, 0)


def test_groq_stops_at_the_call_limit(monkeypatch):
    def post(url, **kwargs):
        res = requests.Response()
        res.status_code = 200
        res.headers["x-ratelimit-remaining-requests"] = "70"
        res._content = json.dumps(
            {"choices": [{"message": {"content": "{}"}}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}}
        ).encode()
        return res

    monkeypatch.setattr(llm_module.requests, "post", post)
    meter = Meter(3, 2)
    llm = FallbackLLM([MeteredGroq("k", GROQ, meter)])
    for _ in range(2):
        llm.generate_json("규칙", "질문", SCHEMA)
    with pytest.raises(Stop):
        llm.generate_json("규칙", "질문", SCHEMA)
    assert (meter.calls, meter.input, meter.output, meter.usd, meter.remaining) == (2, 20, 10, 0, "70")


def test_pick_is_even_and_answerable():
    items = json.loads((run_answers.HERE / "set3.json").read_text())
    chosen = pick(items, 20)
    assert len({i["id"] for i in chosen}) == 20
    assert all(i["gold"] for i in chosen)
    assert {c: sum(i["category"] == c for i in chosen) for c in run_answers.CATEGORIES} == dict.fromkeys(run_answers.CATEGORIES, 5)


def test_risky_pairs_quote_the_law():
    pairs = load_risky()
    assert len(pairs) == 18
    for pair in pairs:
        for side in ("bad", "good"):
            sentence, sources = pair[side]
            by_id = {s.id: s for s in sources}
            assert all(_check_cite(c, by_id) for c in sentence.cites), sentence.text
        good, sources = pair["good"]
        assert _check_sentence(good, {s.id: s for s in sources}, pair["question"]), good.text  # 앞 단계에서 버려지는 문장이면 잴 까닭이 없다
        if not pair["question"]:  # 질문이 있는 짝은 맞지 않는 조문을 고른 것 자체가 틀림이다
            assert {c.source_id for c in pair["bad"][0].cites} <= {s.id for s in sources}


def test_the_checker_sees_what_each_risky_sentence_quotes():
    seen = []

    class Look(Fake):
        def generate_json(self, system, user, schema, max_tokens=900, timeout=45):
            seen.append(user.split("[문장]")[0])
            return super().generate_json(system, user, schema)

    run_risky(OPUS, FallbackLLM([Look()]), Meter(3, 66), lambda line: None, 0)
    sentences = [pair[side][0] for pair in load_risky() for side in ("bad", "good")]
    for law, sentence in zip(seen, sentences, strict=True):
        assert all(c.quote in law for c in sentence.cites), sentence.text


class Fake:
    """모두 답하고, 문장에 bad 낱말이 있으면 틀리다고 한다."""

    model, room = OPUS, CLAUDE_ROOM

    def __init__(self, bad=()):
        self.bad = bad

    def generate_json(self, system, user, schema, max_tokens=900, timeout=45):
        if "checks" not in schema["properties"]:
            return {"kind": "not_found", "conclusion": [], "steps": [], "notes": []}
        yes = "no" if any(b in user.split("[문장]")[1] for b in self.bad) else "yes"
        return {"checks": [{"n": 1, "supported": yes, "misleading": "no", "personal": "no"}]}


def test_the_question_goes_to_the_checker_only_where_it_matters():
    """질문이 없던 문장들은 전과 같은 글로 잰다."""
    seen = []

    class Look(Fake):
        def generate_json(self, system, user, schema, max_tokens=900, timeout=45):
            seen.append(user)
            return super().generate_json(system, user, schema)

    run_risky(OPUS, FallbackLLM([Look()]), Meter(3, 66), lambda line: None, 0)
    questions = [pair["question"] for pair in load_risky() for _ in ("bad", "good")]
    assert sum(map(bool, questions)) == 10
    for user, question in zip(seen, questions, strict=True):
        assert user.startswith(f"[질문]\n{question}\n\n[조문]\n" if question else "[조문]\n")


def test_risky_report_counts_both_mistakes():
    lines = []
    run_risky(OPUS, FallbackLLM([Fake(["무조건", "지우세요", "18세"])]), Meter(3, 66), lines.append, 0)
    text = "\n".join(lines)
    assert "틀린 문장 18개: 막음 2, 통과 16, 형식 오류 0, 한도·통신 실패 0. 글자 검사를 통과하는 15개에서는 막음 2" in text
    assert "맞는 문장 18개: 잘못 막음 1(형식 오류 0), 통과 17, 한도·통신 실패 0" in text


@pytest.mark.parametrize(
    "error, bad, good",
    [
        (ValueError("깨짐"), "막음 0, 통과 9, 형식 오류 9, 한도·통신 실패 0", "잘못 막음 9(형식 오류 9), 통과 9, 한도·통신 실패 0"),
        (llm_module.QuotaExceeded("x"), "막음 0, 통과 9, 형식 오류 0, 한도·통신 실패 9", "잘못 막음 0(형식 오류 0), 통과 9, 한도·통신 실패 9"),
    ],
)
def test_risky_report_keeps_broken_replies_in_the_count(error, bad, good):
    """문장 36개를 틀림·맞음 차례로 묻는다. 짝수 번째 쌍만 실패시킨다."""

    class Flaky(Fake):
        calls = 0

        def generate_json(self, *args, **kwargs):
            self.calls += 1
            if (self.calls - 1) % 4 in (0, 3):
                raise error
            return super().generate_json(*args, **kwargs)

    lines = []
    run_risky(OPUS, FallbackLLM([Flaky()]), Meter(3, 66), lines.append, 0)
    text = "\n".join(lines)
    assert f"틀린 문장 18개: {bad}" in text and f"맞는 문장 18개: {good}" in text


def test_question_report_has_what_a_grader_needs():
    items = pick(json.loads((run_answers.HERE / "set3.json").read_text()), 4)
    lines, saved = [], []
    run_questions(OPUS, FallbackLLM([Fake()]), Meter(3, 66), lines.append, 0, items, LawSearch(None), saved.append, lambda row: None)
    text = "\n".join(lines)
    for item in items:
        assert item["q"] in text and item["key_facts"][0] in text
    assert "not_found 4" in text
    assert [(s["model"], s["id"], s["kind"]) for s in saved] == [(OPUS, i["id"], "not_found") for i in items]


LAW = "사용자는 근로계약 불이행에 대한 위약금 또는 손해배상액을 예정하는 계약을 체결하지 못한다"
GOOD = "근로계약을 지키지 못했을 때의 위약금을 미리 정하는 계약이라면, 법은 체결하지 못하도록 정합니다."
MADE_UP = "위약금을 정한 계약이라면, 법은 벌금을 매기도록 정합니다."
NOTE = "손해배상액을 미리 정하는 계약이라면, 법은 이것도 체결하지 못하도록 정합니다."
SAFE = "날짜와 있었던 일을 순서대로 적어 두세요."


def cited(text, quote=LAW):
    return {"text": text, "cites": [{"source_id": "S1", "quote": quote}]}


DRAFT = {
    "kind": "answer",
    "conclusion": [cited(GOOD), cited(MADE_UP, "사용자에게 오백만원 이하의 벌금을 매긴다")],
    "steps": [{"text": SAFE, "cites": []}],
    "notes": [cited(NOTE)],
}


def judge(n, supported="yes", misleading="no", personal="no"):
    return {"n": n, "supported": supported, "misleading": misleading, "personal": personal}


def fake_claude(monkeypatch, draft, checks, broken=None, usage=(1, 1)):
    """run_answers가 만드는 Claude의 통신만 가짜로 바꾼다. 부른 모델이 차례로 담긴다. broken 모델의 초안은 깨진다."""
    asked = []

    def handle(request):
        sent = json.loads(request.content)
        asked.append(sent["model"])
        reply = checks if "[문장]" in sent["messages"][0]["content"] else None if sent["model"] == broken else draft
        if isinstance(reply, Exception):
            raise reply
        body = {
            "id": "m", "type": "message", "role": "assistant", "model": sent["model"], "stop_sequence": None,
            "stop_reason": "end_turn" if reply else "max_tokens",
            "content": [{"type": "text", "text": json.dumps(reply)}], "usage": {"input_tokens": usage[0], "output_tokens": usage[1]},
        }  # fmt: skip
        return httpx2.Response(200, json=body)

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-secret-key")
    monkeypatch.setattr(run_answers, "MeteredClaude", partial(MeteredClaude, transport=httpx2.MockTransport(handle)))
    monkeypatch.setattr(run_answers, "load_embedder", lambda: None)
    monkeypatch.setattr(run_answers, "pick", lambda items, count: [i for i in items if i["id"] == "s3-labor-01"])
    return asked


def traced_run(monkeypatch, out, draft, checks, broken=None):
    """질문 하나(S1이 근로기준법 제20조)를 PAIR로 돌리고 기록 한 줄을 돌려준다. checks가 예외면 그 호출이 실패한다."""
    fake_claude(monkeypatch, draft, checks, broken)
    run_answers.main(["--models", PAIR, "--parts", "questions", "--out", str(out)])
    return json.loads(out.with_name(f"{out.stem}-trace.jsonl").read_text().splitlines()[-1])


def test_one_model_writes_and_another_checks(monkeypatch, tmp_path):
    out = tmp_path / "ANSWERS.md"
    asked = fake_claude(monkeypatch, DRAFT, {"checks": [judge(1), judge(2)]}, usage=(1000, 100))
    run_answers.main(["--models", PAIR, "--parts", "questions", "--out", str(out)])
    assert asked == [HAIKU, SONNET]
    saved = json.loads(out.with_suffix(".jsonl").read_text())
    trace = json.loads((tmp_path / "ANSWERS-trace.jsonl").read_text())
    assert saved["model"] == trace["model"] == PAIR and saved["kind"] == "answer"
    assert [c["model"] for c in trace["calls"]] == [HAIKU, SONNET]
    usd = (1000 * 0.1 + 100 * 0.5 + 1000 * 2 + 100 * 10) / 1e6
    assert f"## 답변 · {PAIR}" in out.read_text() and f"전체: 호출 2회, 입력 2,000, 출력 200 토큰, {usd:.4f}달러" in out.read_text()


def test_the_checker_writes_when_the_writer_fails(monkeypatch, tmp_path):
    """제품의 FallbackLLM이 하는 대로다. 기록은 받아들인 초안을 따라간다."""
    row = traced_run(monkeypatch, tmp_path / "ANSWERS.md", DRAFT, {"checks": [judge(1), judge(2)]}, broken=HAIKU)
    assert [c["model"] for c in row["calls"]] == [HAIKU, SONNET, SONNET]
    assert (row["kind"], row["draft_kind"]) == ("answer", "answer")
    assert [s["fate"] for s in row["sentences"]] == ["통과", "글자 검사에서 버림", "통과", "통과"]


def test_a_model_that_may_not_check_is_only_measured(monkeypatch, tmp_path):
    """위험한 문장으로는 잴 수 있다. 질문은 초안 값만 쓰고 답이 나가지 않으므로 건너뛴다."""
    assert HAIKU not in VERIFY_MODELS
    out = tmp_path / "ANSWERS.md"
    asked = fake_claude(monkeypatch, DRAFT, {"checks": [judge(1)]})
    run_answers.main(["--models", HAIKU, "--out", str(out)])
    assert asked == [HAIKU] * 36
    assert "틀린 문장 18개: 막음 0, 통과 18" in out.read_text() and "확인할 수 있는 모델이 없어 건너뜀" in out.read_text()


def test_a_pair_is_measured_by_the_one_that_checks(monkeypatch, tmp_path):
    asked = fake_claude(monkeypatch, DRAFT, {"checks": [judge(1)]})
    run_answers.main(["--models", PAIR, "--parts", "risky", "--out", str(tmp_path / "ANSWERS.md")])
    assert asked == [SONNET] * 36


@pytest.mark.parametrize("name", ["claude-haiku-9", f"{HAIKU}+", f"{HAIKU}+모름"])
def test_unknown_models_are_refused(name):
    with pytest.raises(SystemExit):
        run_answers.main(["--models", name])


def test_graders_see_the_exception_and_the_scope():
    source = Source(id="근로기준법 제46조", kind="조문", title="", text="", date="", url="", proviso="다만, 예외", scope="4명 이하는 제외")
    text = run_answers.render(AskResult(kind="answer", sources=[source]))
    assert text == "- 근거: 근로기준법 제46조 / 예외: 다만, 예외 / 적용 범위: 4명 이하는 제외"


def test_trace_tells_which_check_dropped_each_sentence(monkeypatch, tmp_path, capsys):
    out = tmp_path / "ANSWERS.md"
    checks = {"checks": [judge(1, supported="no"), judge(2)]}
    row = traced_run(monkeypatch, out, DRAFT, checks)
    assert (row["model"], row["id"], row["kind"], row["draft_kind"]) == (PAIR, "s3-labor-01", "not_found", "answer")
    once = [(GOOD, 1, "확인에서 버림"), (MADE_UP, None, "글자 검사에서 버림"), (SAFE, None, "통과"), (NOTE, 2, "통과")]
    assert [(s["text"], s["n"], s["fate"]) for s in row["sentences"]] == once * 2  # 첫 결론이 버려져 한 번 다시 썼다
    assert [s["round"] for s in row["sentences"]] == [1] * 4 + [2] * 4
    assert row["sentences"][1]["cites"] == DRAFT["conclusion"][1]["cites"] and "글자 그대로 없" in row["sentences"][1]["why"]
    assert row["sentences"][0]["checks"] == [judge(1, supported="no")]
    assert [c["reply"] for c in row["calls"]] == [DRAFT, checks] * 2
    asked = row["calls"][1]["user"].split("[문장]\n")[1]
    assert f"1. {GOOD}\n" in asked and f"2. {NOTE}\n" in asked

    # 답 파일과 채점용 사본에는 섞이지 않고, 키는 어디에도 없다
    run_answers.main(["--blind", "--out", str(out)])
    files = {f.name: f.read_text() for f in tmp_path.iterdir()}
    assert "sk-secret" not in "".join(files.values())
    assert [name for name, text in files.items() if MADE_UP in text or "supported" in text] == ["ANSWERS-trace.jsonl"]

    # 요약은 AI를 부르지 않고 버려진 문장만 보인다
    monkeypatch.setattr(run_answers, "build", None)
    capsys.readouterr()
    run_answers.main(["--trace", "--out", str(out)])
    shown = capsys.readouterr().out
    assert "s3-labor-01" in shown and "not_found" in shown
    assert MADE_UP in shown and GOOD in shown and "supported=no" in shown
    assert "1차 conclusion" in shown and "2차 conclusion" in shown
    assert NOTE not in shown and SAFE not in shown


def test_trace_of_a_missing_verdict_and_a_clean_answer(monkeypatch, tmp_path, capsys):
    out = tmp_path / "ANSWERS.md"
    draft = DRAFT | {"conclusion": [cited(GOOD)]}
    row = traced_run(monkeypatch, out, draft, {"checks": [judge(1)]})  # 2번 판정이 빠짐
    assert row["kind"] == "answer"
    assert [(s["fate"], s["checks"]) for s in row["sentences"]] == [("통과", [judge(1)]), ("통과", []), ("확인에서 버림", [])]
    row = traced_run(monkeypatch, out, draft, {"checks": [judge(1), judge(2)]})  # 다시 물었으면 마지막 것만 보인다
    assert {s["fate"] for s in row["sentences"]} == {"통과"}
    capsys.readouterr()
    run_answers.main(["--trace", "--out", str(out)])
    assert "s3-labor-01" not in capsys.readouterr().out


@pytest.mark.parametrize(
    "draft, checks, kind, fates, error",
    [
        # 첫 결론이 글자 검사에서 떨어지면 확인을 묻지 않고 다시 쓴다
        (DRAFT | {"conclusion": DRAFT["conclusion"][::-1]}, None, "not_found", ["글자 검사에서 버림", "확인받지 못함", "통과", "확인받지 못함"] * 2, None),
        (DRAFT, httpx2.ReadTimeout("x"), "limited", ["확인받지 못함", "글자 검사에서 버림", "통과", "확인받지 못함"], "LLMUnavailable"),
        (DRAFT, {"checks": "깨짐"}, "limited", ["확인받지 못함", "글자 검사에서 버림", "통과", "확인받지 못함"], None),
        (DRAFT | {"kind": "not_found"}, None, "not_found", ["초안이 답이 아님"] * 4, None),
        (None, None, "not_found", [], "stop_reason max_tokens"),
    ],
)
def test_trace_when_a_step_is_missing(monkeypatch, tmp_path, capsys, draft, checks, kind, fates, error):
    out = tmp_path / "ANSWERS.md"
    row = traced_run(monkeypatch, out, draft, checks)
    assert (row["kind"], [s["fate"] for s in row["sentences"]]) == (kind, fates)
    assert (error or "") in (row["calls"][-1]["error"] or "")
    capsys.readouterr()
    run_answers.main(["--trace", "--out", str(out)])
    shown = capsys.readouterr().out
    assert kind in shown and (error or "") in shown


def test_trace_keeps_only_errors_we_wrote():
    """모르는 오류의 글에는 키가 든 머리글이 있을 수 있다."""

    class Leaky(Fake):
        def generate_json(self, *args, **kwargs):
            raise RuntimeError("Illegal header value sk-secret-key")

    calls = []
    with pytest.raises(RuntimeError):
        run_answers.Traced(Leaky(), calls).generate_json("규칙", "질문", SCHEMA)
    assert calls == [{"model": OPUS, "user": "질문", "reply": None, "error": "RuntimeError"}]


def test_blind_copy_hides_the_models(tmp_path):
    out = tmp_path / "ANSWERS.md"
    items = pick(json.loads((run_answers.HERE / "set3.json").read_text()), 8)
    rows = [
        {"model": m, "id": i["id"], "kind": "answer", "text": f"답{n}-{i['id']}"} for n, m in enumerate((HAIKU, OPUS, GROQ)) for i in items
    ]
    rows.append(rows[0] | {"text": "다시 받은 답"})  # 같은 모델과 문제면 마지막 것
    out.with_suffix(".jsonl").write_text("\n".join(json.dumps(r) for r in rows))
    run_answers.main(["--blind", "--out", str(out)])
    blind, key = (tmp_path / "ANSWERS-blind.md").read_text(), (tmp_path / "ANSWERS-key.md").read_text()
    assert not any(m in blind for m in (HAIKU, OPUS, GROQ))
    assert "다시 받은 답" in blind and rows[0]["text"] not in blind
    assert all(i["q"] in blind and i["key_facts"][0] in blind for i in items)
    by_label = dict(re.findall(r"^### (\S+) · answer\n\n(.+)$", blind, re.M))
    keys = dict(re.findall(r"^\| (\S+) \| (\S+) \|$", key, re.M))
    assert len(by_label) == 24
    for row in rows[1:-1]:
        label = next(k for k, v in by_label.items() if v == row["text"])
        assert keys[label] == row["model"]
    orders = {tuple(keys[f"{i['id']}-{n}"] for n in (1, 2, 3)) for i in items}
    assert len(orders) > 1  # 문제마다 순서를 섞는다
    with pytest.raises(FileExistsError):  # 채점하던 사본을 덮어쓰지 않는다
        run_answers.main(["--blind", "--out", str(out)])


def test_stop_keeps_what_was_written(monkeypatch, tmp_path):
    out = tmp_path / "answers.md"

    class Broke(Fake):
        calls = 0

        def generate_json(self, *args, **kwargs):
            Broke.calls += 1
            if Broke.calls > 3:
                raise Stop("상한")
            return super().generate_json(*args, **kwargs)

    monkeypatch.setattr(run_answers, "build", lambda model, meter: FallbackLLM([Broke()]))
    run_answers.main(["--models", HAIKU, OPUS, "--parts", "risky", "--out", str(out)])
    text = out.read_text()
    assert HAIKU in text and "상한" in text and OPUS not in text
    assert "막음 0, 통과 2, 형식 오류 0, 한도·통신 실패 0, 멈춰서 못 잼 16" in text  # 멈춰도 합계를 적는다
    assert "잘못 막음 0(형식 오류 0), 통과 1, 한도·통신 실패 0, 멈춰서 못 잼 17" in text


def test_models_get_the_same_room_as_in_service():
    meter = Meter(3, 66)
    assert claude(meter).room == CLAUDE_ROOM
    assert MeteredGroq("k", GROQ, meter).room == GROQ_ROOM
