"""AI 모델 비교. 실제 AI를 부르므로 돈과 무료 한도를 쓴다.

risky: tools/eval/risky.json의 틀린 문장과 짝이 되는 맞는 문장을 확인 호출에 넣어, 막는 비율과 잘못 막는 비율을 잰다.
questions: set3에서 고른 문제에 답하게 하고 전문을 남긴다. 채점은 사람이 한다. 다시 묻지 않는다.

실행: GROQ_API_KEY와 ANTHROPIC_API_KEY를 환경에 두고
HF_HOME=<모델 폴더> HF_HUB_OFFLINE=1 .venv/bin/python -m tools.eval.run_answers --models claude-haiku-5-5 --max-usd 3
"쓰는 모델+확인하는 모델"로 적으면 제품처럼 앞에서부터 묻고, 확인은 VERIFY_MODELS에 든 모델만 한다. 예: claude-haiku-5-5+claude-sonnet-5-6
모델 하나로 위험한 문장을 잴 때는 VERIFY_MODELS에 없어도 그 모델에게 묻는다. 확인을 맡겨도 되는지 보는 시험이기 때문이다.
결과는 --out 파일 끝에 덧붙이고, 답은 같은 이름의 .jsonl에도 남긴다. 비용 상한은 한 번 실행할 때마다 새로 센다.

채점: 모두 돌린 뒤 --blind로 모델 이름을 가리고 순서를 섞은 사본(-blind.md)과 대조표(-key.md)를 만든다. AI를 부르지 않는다.
채점하는 사람에게는 사본만 준다.

까닭 찾기: 질문마다 AI와 주고받은 글과, 초안의 문장이 어디서 버려졌는지를 -trace.jsonl에 따로 남긴다.
--trace는 AI를 부르지 않고 그 가운데 답이 나가지 않은 질문과 버려진 문장만 보여 준다.
"""

import argparse
import json
import os
import random
import re
import statistics
import time
from collections import Counter
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

import anthropic

from backend.api.ask import load_sources
from backend.core.llm import (
    CLAUDE_THINKING_TOKENS,
    TIMEOUT,
    ClaudeLLM,
    FallbackLLM,
    GroqLLM,
    LLMUnavailable,
)
from backend.law.answer import (
    MAX_SENTENCES,
    REWRITE,
    VERIFY_MODELS,
    AskResult,
    Checks,
    Cite,
    Draft,
    Dropped,
    Record,
    Sentence,
    Source,
    UnreadableCheck,
    _check_one,
    _check_sentence,
    answer,
    verify_support,
)
from backend.law.search import LawSearch, load_embedder

HERE = Path(__file__).parent
CATEGORIES = ("labor", "lease", "consumer", "traffic")
OVERLAP = "[겹침"  # set3 note: set1·set2와 사실상 같은 문제
# 100만 토큰에 드는 달러(입력, 출력). 2026-12-10 공식 가격. Groq는 무료 한도로 쓴다.
PRICES = {
    "claude-haiku-5-5": (0.1, 0.5),
    "claude-sonnet-5-6": (2, 10),
    "claude-opus-5-6": (4, 20),
    "openai/gpt-oss-120b": (0, 0),
}


class Stop(BaseException):
    """상한에 닿음. 답변 코드가 Exception을 모두 잡으므로 그 위로 둔다."""


class Meter:
    """호출 수, 토큰, 비용. 다음 호출의 최대 비용까지 더해 상한을 넘을 것 같으면 부르기 전에 멈춘다."""

    def __init__(self, max_usd: float, groq_max: int):
        self.max_usd, self.groq_max = max_usd, groq_max
        self.calls = self.input = self.output = self.groq_calls = 0
        self.usd = self._unbilled = 0.0
        self.remaining = ""  # Groq가 알려 준 오늘 남은 요청 수

    def before(self, model: str, prompt: str, max_output: int) -> None:
        price_in, price_out = PRICES[model]
        # 토큰 수는 글의 바이트 수를 넘지 않는다
        worst = (len(prompt.encode()) * price_in + max_output * price_out) / 1e6
        if self.usd + worst > self.max_usd:
            raise Stop(f"비용 상한 {self.max_usd}달러에 닿음 (지금까지 {self.usd:.3f}달러)")
        if model.startswith("openai/"):
            if self.groq_calls >= self.groq_max:
                raise Stop(f"Groq 호출 상한 {self.groq_max}회에 닿음")
            self.groq_calls += 1
        self.calls += 1
        self._unbilled = worst
        self.usd += worst  # 청구 내용을 받지 못하면(시간 초과) 가장 비싼 경우로 남는다

    def after(self, model: str, tokens_in: int, tokens_out: int) -> None:
        price_in, price_out = PRICES[model]
        self.input += tokens_in
        self.output += tokens_out
        self.usd += (tokens_in * price_in + tokens_out * price_out) / 1e6 - self._unbilled
        self._unbilled = 0.0


class MeteredClaude(ClaudeLLM):
    def __init__(self, api_key: str, model: str, meter: Meter, **client):
        def bill(response):
            response.read()
            usage = response.json().get("usage", {}) if response.status_code == 200 else {}
            meter.after(model, usage.get("input_tokens", 0), usage.get("output_tokens", 0))

        super().__init__(api_key, model, anthropic.DefaultHttpxClient(event_hooks={"response": [bill]}, **client))
        self._meter = meter

    def generate_json(self, system, user, schema, max_tokens=900, timeout=TIMEOUT):
        prompt = system + user + json.dumps(schema, ensure_ascii=False)
        self._meter.before(self.model, prompt, max_tokens + CLAUDE_THINKING_TOKENS)
        return super().generate_json(system, user, schema, max_tokens, timeout)


class MeteredGroq(GroqLLM):
    def __init__(self, api_key: str, model: str, meter: Meter):
        super().__init__(api_key, model)
        self._meter = meter

    def generate_json(self, system, user, schema, max_tokens=900, timeout=TIMEOUT):
        if time.monotonic() >= self._blocked_until:  # 쉬는 중이면 부르지 않으므로 세지 않는다
            self._meter.before(self.model, "", 0)
        return super().generate_json(system, user, schema, max_tokens, timeout)

    def _watch_quota(self, response) -> None:
        usage = response.json().get("usage", {}) if response.status_code == 200 else {}
        self._meter.after(self.model, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))
        self._meter.remaining = response.headers.get("x-ratelimit-remaining-requests", self._meter.remaining)
        super()._watch_quota(response)


def model_name(text: str) -> str:
    """--models의 값: 모델 하나, 또는 묻는 차례대로 +로 이은 것."""
    if unknown := [m for m in text.split("+") if m not in PRICES]:
        raise argparse.ArgumentTypeError(f"모르는 모델 {unknown}. 고를 수 있는 것: {', '.join(PRICES)}")
    return text


def build(name: str, meter: Meter) -> FallbackLLM:
    return FallbackLLM(
        [
            MeteredClaude(os.environ["ANTHROPIC_API_KEY"], model, meter)
            if model.startswith("claude")
            else MeteredGroq(os.environ["GROQ_API_KEY"], model, meter)
            for model in name.split("+")
        ]
    )


class AskedAnyway:
    """VERIFY_MODELS에 없는 모델에게도 묻는다."""

    def __init__(self, llm: FallbackLLM):
        self._llm = llm

    def generate_json(self, *args, models=None, **kwargs):
        return self._llm.generate_json(*args, **kwargs)


def pick(items: list[dict], count: int) -> list[dict]:
    """정답이 있는 문제를 분야마다 똑같이. 앞 세트와 겹치지 않는 문제부터."""
    scored = sorted((i for i in items if i["gold"]), key=lambda i: OVERLAP in i["note"])
    return [i for c in CATEGORIES for i in [i for i in scored if i["category"] == c][: count // len(CATEGORIES)]]


def load_risky() -> list[dict]:
    """{"shape", "question", "bad": (문장, 근거들), "good": (문장, 근거들)}. 질문은 그것을 알아야 가릴 수 있는 문장에만 있다."""

    def read(side: dict) -> tuple[Sentence, list[Source]]:
        cites = [Cite(source_id=id, quote=quote) for id, quote in side["cites"]]
        return Sentence(text=side["text"], cites=cites), [load_sources()[id] for id in dict.fromkeys(c.source_id for c in cites)]

    pairs = json.loads((HERE / "risky.json").read_text(encoding="utf-8"))
    return [{"shape": p["shape"], "question": p.get("question", ""), "bad": read(p["bad"]), "good": read(p["good"])} for p in pairs]


def used(meter: Meter, before: tuple) -> str:
    calls, tokens_in, tokens_out, usd = before
    line = f"호출 {meter.calls - calls}회, 입력 {meter.input - tokens_in:,}, 출력 {meter.output - tokens_out:,} 토큰, {meter.usd - usd:.4f}달러"
    return line + (f", Groq 남은 요청 {meter.remaining}" if meter.remaining else "")


def snapshot(meter: Meter) -> tuple:
    return meter.calls, meter.input, meter.output, meter.usd


def seconds(times: list[float]) -> str:
    if not times:
        return "잰 것 없음"
    return f"중앙 {statistics.median(times):.1f}초, 최대 {max(times):.1f}초"


def letters_pass(sentence: Sentence, sources: list[Source], question: str) -> bool:
    try:
        return bool(_check_sentence(sentence, {s.id: s for s in sources}, question))
    except Dropped:
        return False


def run_risky(model: str, llm: FallbackLLM, meter: Meter, write: Callable[[str], None], pause: float) -> None:
    write(f"\n## 위험한 문장 · {model}\n\n| 꼴 | 문장 | 글자 검사 | 확인 호출 | 초 |\n|---|---|---|---|---|")
    start, times, pairs = snapshot(meter), [], load_risky()
    checker = AskedAnyway(llm) if len(llm.llms) == 1 else llm
    letters = {
        (n, side): "통과" if letters_pass(*p[side], p["question"]) else "막힘"
        for n, p in enumerate(pairs)
        for side in ("bad", "good")
    }
    verdicts: dict[tuple[int, str], str] = {}
    try:
        for (n, side), letter in letters.items():
            sentence, sources = pairs[n][side]
            began = time.monotonic()
            try:
                [fault] = verify_support([sentence], sources, checker, Record(), TIMEOUT, pairs[n]["question"])
                verdict = "막음" if fault else "통과"
            except UnreadableCheck:
                verdict = "형식 오류"
            except LLMUnavailable:
                verdict = "한도·통신 실패"
            verdicts[n, side] = verdict
            times.append(time.monotonic() - began)
            name = "틀림" if side == "bad" else "맞음"
            write(f"| {pairs[n]['shape']} | {name}: {sentence.text} | {letter} | {verdict} | {times[-1]:.1f} |")
            time.sleep(pause)
    finally:  # 상한에서 멈춰도 합계를 남긴다
        bad, good = (Counter(v for (_, s), v in verdicts.items() if s == side) for side in ("bad", "good"))
        left = [f", 멈춰서 못 잼 {len(pairs) - c.total()}" if c.total() < len(pairs) else "" for c in (bad, good)]
        hard = [k for k, letter in letters.items() if k[1] == "bad" and letter == "통과"]
        write(
            f"\n틀린 문장 {len(pairs)}개: 막음 {bad['막음']}, 통과 {bad['통과']}, 형식 오류 {bad['형식 오류']}, "
            f"한도·통신 실패 {bad['한도·통신 실패']}{left[0]}. "
            f"글자 검사를 통과하는 {len(hard)}개에서는 막음 {sum(verdicts.get(k) == '막음' for k in hard)}"
        )
        # 형식이 깨지면 서비스에서는 답이 나가지 않으므로, 맞는 문장이면 잘못 막은 것이다
        write(
            f"\n맞는 문장 {len(pairs)}개: 잘못 막음 {good['막음'] + good['형식 오류']}(형식 오류 {good['형식 오류']}), "
            f"통과 {good['통과']}, 한도·통신 실패 {good['한도·통신 실패']}{left[1]}"
        )
        write(f"\n{seconds(times)}. {used(meter, start)}")


def render(result: AskResult) -> str:
    lines = []
    for name, part in (("결론", result.conclusion), ("할 일", result.steps), ("함께 알 점", result.notes)):
        for s in part:
            lines.append(f"- {name}: {s.text}" + "".join(f"\n  - [{c.source_id}] {c.quote}" for c in s.cites))
    for s in result.sources:
        shown = (f" / 예외: {' '.join(s.proviso.split())}" if s.proviso else "") + (f" / 적용 범위: {s.scope}" if s.scope else "")
        lines.append(f"- 근거: {s.id}{shown}")
    return "\n".join(lines)


def for_grader(item: dict) -> str:
    return f"채점용 핵심 사실: {' / '.join(item['key_facts'])}\n정답 조문: {', '.join(item['gold'])}"


class Traced:
    """AI 하나를 감싸 주고받은 글을 calls에 적는다."""

    def __init__(self, llm, calls: list[dict]):
        self._llm, self._calls = llm, calls
        self.model, self.room = llm.model, llm.room

    def generate_json(self, system, user, schema, max_tokens=900, timeout=TIMEOUT):
        call = {"model": self.model, "user": user, "reply": None, "error": None}
        self._calls.append(call)
        try:
            call["reply"] = self._llm.generate_json(system, user, schema, max_tokens, timeout)
        except Exception as e:
            ours = type(e) is ValueError or isinstance(e, LLMUnavailable)  # 다른 오류의 글에는 키가 들어 있을 수 있다
            call["error"] = type(e).__name__ + (f": {e}" if ours else "")
            raise
        return call["reply"]


def follow(calls: list[dict], question: str) -> dict:
    """초안의 문장이 저마다 어디까지 갔는지. 다시 썼으면 두 초안을 차례로 담고, draft_kind는 마지막 초안의 것이다."""
    again = next((i for i, c in enumerate(calls) if REWRITE in c["user"]), len(calls))
    rounds = [_follow_round(part, question) for part in (calls[:again], calls[again:]) if part]
    rows = [row | {"round": n} for n, (_, sentences) in enumerate(rounds, 1) for row in sentences]
    return {"draft_kind": rounds[-1][0] if rounds else None, "sentences": rows}


def _follow_round(calls: list[dict], question: str) -> tuple[str | None, list[dict]]:
    """초안 하나의 (종류, 문장들). 글자 검사는 같은 코드로 다시 하고, 확인은 주고받은 글에서 읽는다."""
    # 앞 모델이 실패하면 다음 모델에게 다시 묻는다. 쓰인 것은 저마다 마지막 것이다
    drafted = [c for c in calls if "\n[문장]\n" not in c["user"]][-1:]
    checked = [c for c in calls if "\n[문장]\n" in c["user"]][-1:]
    try:
        draft = Draft.model_validate(drafted[0]["reply"])
    except (IndexError, ValueError):
        return None, []
    ids = re.findall(r"^\[(S\d+)\] (.+?)\(", drafted[0]["user"], re.M)
    sources = {number: load_sources()[id] for number, id in ids}
    asked, checks = "", []
    if checked:
        try:
            checks = Checks.model_validate(checked[0]["reply"]).checks
            asked = checked[0]["user"]
        except ValueError:  # 확인하는 AI의 답이 없거나 읽을 수 없다
            pass
    rows, n = [], 0
    for part, most in MAX_SENTENCES.items():
        for i, raw in enumerate(getattr(draft, part)):
            passed, why = None, ""
            try:
                passed = _check_one(part, raw, sources, question)
            except Dropped as e:
                why = str(e)
            row = {"part": part, **raw.model_dump(), "n": None, "checks": [], "why": ""}
            if draft.kind != "answer":
                row["fate"] = "초안이 답이 아님"
            elif i >= most:
                row["fate"] = "문장 수를 넘음"
            elif not passed:
                row |= {"fate": "글자 검사에서 버림", "why": why}
            elif not passed.cites:  # 근거 없이 내보내는 할 일
                row["fate"] = "통과"
            else:
                n += 1  # verify_support가 매기는 번호
                if f"\n{n}. {passed.text}\n" in asked:
                    row |= {"n": n, "checks": [c.model_dump() for c in checks if c.n == n]}
                    row["fate"] = "통과" if row["checks"] and not any(map(faults, row["checks"])) else "확인에서 버림"
                else:
                    row["fate"] = "확인받지 못함"
            rows.append(row)
    return draft.kind, rows


def faults(check: dict) -> list[str]:
    good = {"supported": "yes", "misleading": "no", "personal": "no"}
    return [f"{name}={check[name]}" for name, want in good.items() if check[name] != want]


def show_trace(path: Path, models: list[str] | None) -> None:
    """답이 나가지 않은 질문과 버려진 문장. 같은 모델과 문제면 마지막 것만."""
    rows = {(r["model"], r["id"]): r for r in map(json.loads, path.read_text(encoding="utf-8").splitlines())}
    for row in rows.values():
        dropped = [s for s in row["sentences"] if s["fate"] != "통과"]
        if models and row["model"] not in models or row["kind"] == "answer" and not dropped:
            continue
        print(f"\n{row['id']} · {row['model']} · {row['kind']} (초안 {row['draft_kind']}, 호출 {len(row['calls'])}회)")
        for call in row["calls"]:
            if call["error"]:
                print(f"  오류: {call['error']}")
        for s in dropped:
            why = ", ".join(f for c in s["checks"] for f in faults(c)) or s.get("why") or ("판정 없음" if s["n"] else "")
            print(f"  - {s.get('round', 1)}차 {s['part']} · {s['fate']}{why and f' ({why})'}: {s['text']}")
            for c in s["cites"]:
                print(f"      [{c['source_id']}] {c['quote']}")


def run_questions(
    model: str,
    llm: FallbackLLM,
    meter: Meter,
    write: Callable[[str], None],
    pause: float,
    items: list[dict],
    search: LawSearch,
    save: Callable[[dict], None],
    trace: Callable[[dict], None],
) -> None:
    write(f"\n## 답변 · {model}")
    start, times, kinds = snapshot(meter), [], Counter()
    try:
        for item in items:
            before, began, calls = snapshot(meter), time.monotonic(), []
            result = answer(item["q"], [], False, search, FallbackLLM([Traced(one, calls) for one in llm.llms]))
            times.append(time.monotonic() - began)
            kinds[result.kind] += 1
            text = render(result)
            save({"model": model, "id": item["id"], "kind": result.kind, "text": text})
            trace({"model": model, "id": item["id"], "kind": result.kind, **follow(calls, item["q"]), "calls": calls})
            write(f"\n### {item['id']} · {result.kind} · {times[-1]:.1f}초 · {used(meter, before)}")
            write(f"\n질문: {item['q']}\n\n{text}\n\n{for_grader(item)}")
            time.sleep(pause)
    finally:
        counts = ", ".join(f"{kind} {n}" for kind, n in kinds.most_common())
        write(f"\n{model} 합계({len(times)}/{len(items)}문제): {counts}. {seconds(times)}. {used(meter, start)}")


def load_set3() -> list[dict]:
    return json.loads((HERE / "set3.json").read_text(encoding="utf-8"))


def write_blind(out: Path) -> None:
    """모델 이름을 가리고 문제마다 순서를 섞은 사본과 대조표. 이미 있으면 덮어쓰지 않는다."""
    answers: dict[str, dict[str, dict]] = {}
    for line in out.with_suffix(".jsonl").read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        answers.setdefault(row["id"], {})[row["model"]] = row
    blind, key = ["# 채점용 사본"], ["# 대조표\n\n| 답 | 모델 |\n|---|---|"]
    for item in load_set3():
        rows = list(answers.get(item["id"], {}).values())
        if rows:
            blind.append(f"\n## {item['id']}\n\n질문: {item['q']}\n\n{for_grader(item)}")
        random.shuffle(rows)
        for n, row in enumerate(rows, 1):
            blind.append(f"\n### {item['id']}-{n} · {row['kind']}\n\n{row['text']}")
            key.append(f"| {item['id']}-{n} | {row['model']} |")
    for name, lines in (("blind", blind), ("key", key)):
        with out.with_name(f"{out.stem}-{name}.md").open("x", encoding="utf-8") as file:
            file.write("\n".join(lines) + "\n")


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--models", nargs="+", type=model_name, help="비우면 모델마다 하나씩(--trace에서는 모두)")
    p.add_argument("--parts", nargs="+", default=["risky", "questions"], choices=["risky", "questions"])
    p.add_argument("--questions", type=int, default=20, help="4의 배수")
    p.add_argument("--max-usd", type=float, default=3)
    p.add_argument("--groq-max", type=int, default=66)
    p.add_argument("--groq-pause", type=float, nargs=2, default=[20, 65], help="문장 하나, 질문 하나 뒤에 쉬는 초(분당 토큰 한도)")
    p.add_argument("--out", type=Path, default=HERE / "ANSWERS.md")
    p.add_argument("--blind", action="store_true", help="AI를 부르지 않고 채점용 사본과 대조표만 만든다")
    p.add_argument("--trace", action="store_true", help="AI를 부르지 않고 버려진 문장과 까닭만 보여 준다")
    args = p.parse_args(argv)
    trace_path = args.out.with_name(f"{args.out.stem}-trace.jsonl")
    if args.blind:
        return write_blind(args.out)
    if args.trace:
        return show_trace(trace_path, args.models)

    meter = Meter(args.max_usd, args.groq_max)
    llms = {model: build(model, meter) for model in args.models or PRICES}
    with args.out.open("a", encoding="utf-8") as file, args.out.with_suffix(".jsonl").open("a", encoding="utf-8") as rows:

        def write(line: str) -> None:
            print(line, file=file, flush=True)

        def save(row: dict) -> None:
            print(json.dumps(row, ensure_ascii=False), file=rows, flush=True)

        def trace(row: dict) -> None:
            with trace_path.open("a", encoding="utf-8") as traces:
                print(json.dumps(row, ensure_ascii=False), file=traces)

        write(f"\n# {datetime.now():%Y-%m-%d %H:%M} 실행")
        try:
            if "risky" in args.parts:
                for model, llm in llms.items():
                    run_risky(model, llm, meter, write, args.groq_pause[0] if "openai/" in model else 0)
            if "questions" in args.parts:
                items = pick(load_set3(), args.questions)
                search = LawSearch(load_embedder())
                for model, llm in llms.items():
                    if not any(one.model in VERIFY_MODELS for one in llm.llms):
                        write(f"\n## 답변 · {model}\n\n확인할 수 있는 모델이 없어 건너뜀")
                        continue
                    pause = args.groq_pause[1] if "openai/" in model else 0
                    run_questions(model, llm, meter, write, pause, items, search, save, trace)
        except Stop as e:
            write(f"\n멈춤: {e}")
        write(f"\n전체: {used(meter, (0, 0, 0, 0))}")
    print(f"{args.out}: {used(meter, (0, 0, 0, 0))}")


if __name__ == "__main__":
    main()
