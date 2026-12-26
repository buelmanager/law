"""검색 평가. 정답 조문 가운데 하나라도 상위 k에 들면 맞힌 것으로 센다.

실행: HF_HOME=<모델 폴더> HF_HUB_OFFLINE=1 .venv/bin/python -m tools.eval.run_retrieval --set 1 2 3 4 --mode full word
결과는 마크다운으로 찍는다. 정답이 빈 문제는 분모에서 빼고 따로 보인다.
"""

import argparse
import json
import re
from collections import Counter
from pathlib import Path

from backend.law.corpus import load_expansions
from backend.law.search import LawSearch, load_embedder

HERE = Path(__file__).parent
KS = (1, 3, 5, 8, 10)  # 5: 합격선, 8: 답변 AI에 건네는 개수
DEPTH = 50
CATEGORIES = ("labor", "lease", "consumer", "traffic")
OVERLAP = "[겹침"  # set3 note: set1·set2와 사실상 같은 문제
NEAR = 0.6


def pairs(text: str) -> Counter:
    s = re.sub(r"[^가-힣a-z0-9]", "", text.lower())
    return Counter(s[i : i + 2] for i in range(len(s) - 1))


def dice(a: Counter, b: Counter) -> float:
    return 2 * (a & b).total() / ((a.total() + b.total()) or 1)


def row(name: str, results: list[dict]) -> str:
    hits = [str(sum(r["rank"] <= k for r in results)) for k in KS]
    return f"| {name} | {len(results)} | " + " | ".join(hits) + " |"


def evaluate(search: LawSearch, items: list[dict], phrases: list[tuple[str, str, Counter]]) -> list[dict]:
    out = []
    for item in items:
        hits = search.articles(item["q"], DEPTH)
        ids = [h.article.id for h in hits]
        q = pairs(item["q"])
        out.append(
            item
            | {
                "hits": hits,
                "rank": min((ids.index(g) + 1 for g in item["gold"] if g in ids), default=999),
                "near": max((dice(q, p), owner, text) for owner, text, p in phrases),
            }
        )
    return out


def report(name: str, results: list[dict]) -> None:
    scored = [r for r in results if r["gold"]]
    print(f"\n### {name}\n\n| 묶음 | 문제 | " + " | ".join(f"{k}위" for k in KS) + " |\n|---|" + "---|" * (len(KS) + 1))
    print(row("전체", scored))
    for c in CATEGORIES:
        print(row(c, [r for r in scored if r["category"] == c]))
    if any(OVERLAP in r["note"] for r in scored):
        print(row("겹치지 않음", [r for r in scored if OVERLAP not in r["note"]]))
        print(row("겹침", [r for r in scored if OVERLAP in r["note"]]))
    far = [r for r in scored if r["near"][0] < NEAR]
    print(row(f"거의 같은 표현(Dice {NEAR} 이상) 있는 문제 뺌", far))

    print("\n5위 밖:\n\n| id | 질문 | 정답 | 순위 | 나온 조문 1~5위 |\n|---|---|---|---|---|")
    for r in scored:
        if r["rank"] > 5:
            rank = r["rank"] if r["rank"] < 999 else f"{DEPTH}위 밖"
            top = "<br>".join(h.article.id for h in r["hits"][:5])
            print(f"| {r['id']} | {r['q']} | {', '.join(r['gold'])} | {rank} | {top} |")

    empty = [r for r in results if not r["gold"]]
    if empty:
        print("\n정답이 빈 문제:\n\n| id | 질문 | 1위 | 코사인 | 2·3위 |\n|---|---|---|---|---|")
        for r in empty:
            first, *rest = r["hits"][:3]
            print(f"| {r['id']} | {r['q']} | {first.article.id} | {first.cosine:.3f} | {', '.join(h.article.id for h in rest)} |")
        cosines = sorted(r["hits"][0].cosine for r in scored)
        if cosines[-1]:  # 낱말 전용이면 모두 0
            print(f"\n정답이 있는 문제의 1위 코사인: 최소 {cosines[0]:.3f}, 중앙 {cosines[len(cosines) // 2]:.3f}, 최대 {cosines[-1]:.3f}")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--set", nargs="+", type=int, default=[1, 2, 3, 4], choices=[1, 2, 3, 4])
    p.add_argument("--mode", nargs="+", default=["full"], choices=["word", "full"])
    args = p.parse_args()

    phrases = [(owner, text, pairs(text)) for owner, texts in load_expansions().items() for text in texts]
    for mode in args.mode:
        search = LawSearch(load_embedder() if mode == "full" else None)
        for n in args.set:
            results = evaluate(search, json.loads((HERE / f"set{n}.json").read_text()), phrases)
            report(f"set{n} · {mode}", results)
            near = [r for r in results if r["near"][0] >= NEAR]
            print(f"\n거의 같은 표현이 있는 문제 {len(near)}개" + (":" if near else ""))
            for r in near:
                score, owner, text = r["near"]
                print(f"- {r['id']} {score:.2f} {owner}{' (정답 조문)' if owner in r['gold'] else ''}: {text}")


if __name__ == "__main__":
    main()
