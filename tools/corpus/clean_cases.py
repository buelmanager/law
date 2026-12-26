"""검색 색인 백업에서 판례·해석례를 추려 corpus/cases.json 을 만든다.

  python tools/corpus/clean_cases.py <백업.json.gz>

뺄 문서와 이유는 case_exclusions.json 에 사람이 읽고 적는다. 거기 없는 문서는 모두 들어간다.
백업에 없던 판례는 case_additions.json 에 적고 add_cases.py 로 넣는다. 여기서 다시 만들어도 남는다.
"""

import datetime
import gzip
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "corpus" / "cases.json"
EXCLUSIONS = Path(__file__).resolve().parent / "case_exclusions.json"
ADDITIONS = Path(__file__).resolve().parent / "case_additions.json"
LIMIT = 1500

# 종류별로: 원본 출처의 앞말, 요지로 쓸 조각과 이름, 원문 주소
KINDS = {
    "precedent": ("판례", "판례", {"summary": "판시사항", "holding": "판결요지"}, "prec"),
    "interpretation": ("해석례", "법령해석례", {"question": "질의요지", "answer": "회답"}, "expc"),
}


def clean(s: str) -> str:
    s = re.sub(r"(\d+\))\1", r"\1", s)  # 원본에는 각주 번호가 "1)1)"처럼 두 번 찍혀 있다
    return re.sub(r"\s+", " ", re.sub(r"<br\s*/?>", " ", s)).strip()


def cut(text: str, limit: int) -> str:
    """limit 안에 드는 마지막 문장까지 남긴다. 판시사항은 마침표가 없어 다음 번호([2]) 앞도 문장 끝으로 본다.

    한글 뒤의 마침표만 보므로 "2008. 3. 21." 같은 날짜에서는 자르지 않는다.
    닫히지 않은 괄호 안도 문장 끝이 아니다.
    """
    if len(text) <= limit:
        return text
    ends = [m.end() for m in re.finditer(r"(?<=[가-힣)])\.(?=\s)|(?=\s\[\d+\] )", text) if m.end() <= limit]
    return text[: max(e for e in ends if text.count("(", 0, e) <= text.count(")", 0, e))]


def build(chunks: list[dict], excluded: dict[str, str]) -> list[dict]:
    docs: dict[str, list[dict]] = {}
    for c in chunks:
        kind, prefix, _, _ = KINDS[c["metadata"]["type"]]
        docs.setdefault(f"{kind} {c['metadata']['source'].removeprefix(prefix + ' ')}", []).append(c)
    if unknown := set(excluded) - set(docs):
        raise ValueError(f"원본에 없는 제외 id: {sorted(unknown)}")

    rows = []
    for id_ in sorted(set(docs) - set(excluded)):
        meta = docs[id_][0]["metadata"]
        kind, _, parts, page = KINDS[meta["type"]]
        (seq,) = {c["id"].split("_")[1] for c in docs[id_]}  # 같은 사건이 두 번 실렸으면 여기서 멈춘다
        text = {c["metadata"]["chunk_type"]: clean(c["content"]) for c in docs[id_]}
        gist = "\n".join(text[k] for k in parts if k in text)
        for k, label in parts.items():
            if k in text and not text[k].startswith(f"[{label}] "):
                raise ValueError(f"{id_}: 조각 첫머리가 [{label}]이 아니다")
        if not gist or (kind == "해석례" and ("answer" not in text or len(gist) > LIMIT)):
            raise ValueError(f"{id_}: 요지나 회답이 없거나, 회답이 잘린다")
        rows.append(
            dict(
                id=id_,
                kind=kind,
                title=clean(meta["title"]),
                date=datetime.datetime.strptime(meta["date"], "%Y%m%d").date().isoformat(),
                court=meta.get("court") or meta["responder"],
                gist=cut(gist, LIMIT),
                url=f"https://www.law.go.kr/{page}InfoP.do?{page}Seq={seq}",
            )
        )
    return rows


def keep_added(rows: list[dict], old: list[dict], added: set[str]) -> list[dict]:
    """따로 넣은 판례를 지금 cases.json 에서 그대로 옮겨 담는다."""
    kept = [c for c in old if c["id"] in added]
    if lost := added - {c["id"] for c in kept}:
        raise ValueError(f"cases.json 에 없다. add_cases.py 를 먼저 돌린다: {sorted(lost)}")
    return sorted([c for c in rows if c["id"] not in added] + kept, key=lambda c: c["id"])


if __name__ == "__main__":
    with gzip.open(sys.argv[1], "rt", encoding="utf-8") as f:
        source = json.load(f)["results"]
    cases = build(source, json.loads(EXCLUSIONS.read_text(encoding="utf-8")))
    added = {x["id"] for x in json.loads(ADDITIONS.read_text(encoding="utf-8"))}
    cases = keep_added(cases, json.loads(OUT.read_text(encoding="utf-8")), added)
    OUT.write_text(json.dumps(cases, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(f"{len(cases)}건 → {OUT}")
