"""case_additions.json 에 적힌 판례를 공식 원문에서 받아 corpus/cases.json 에 넣는다. 다시 돌리면 새로 받아 바꾼다.

  python -m tools.corpus.add_cases

판시사항과 판결요지를 그대로 옮긴다. 길면 issues(판시사항)와 paragraphs(판결요지)에 적은 문단만 넣고, 건너뛴 자리에 "…"를 둔다.
도구가 준 글이 공식 판례 화면에도 있는지 견주고, 다르면 넣지 않고 멈춘다.
"""

import datetime
import html
import json
import re
import urllib.request

from tools.corpus.clean_cases import ADDITIONS, LIMIT, OUT, clean
from tools.corpus.fetch_laws import call


def pick(paragraphs: list[str], wanted: list[int] | None) -> str:
    out, last = [], 0
    for n in wanted or range(1, len(paragraphs) + 1):
        if n != last + 1:
            out.append("…")
        out.append(paragraphs[n - 1])
        last = n
    if last != len(paragraphs):
        out.append("…")
    return " ".join(out)


def add(item: dict) -> dict:
    number = item["id"].removeprefix("판례 ")
    raw = call("get_precedent", "판결요지", case_no=number.split("·")[0])
    if raw["사건번호"].replace(", ", "·") != number:
        raise ValueError(f"다른 판례가 왔다: {number} → {raw['사건번호']}")
    issues, paragraphs = ([clean(x) for x in raw[k].split("\n") if x.strip()] for k in ("판시사항", "판결요지"))
    gist = f"[판시사항] {pick(issues, item.get('issues'))}\n[판결요지] {pick(paragraphs, item.get('paragraphs'))}"
    if len(gist) > LIMIT:
        raise ValueError(f"{number}: {len(gist)}자. paragraphs 로 줄인다")

    with urllib.request.urlopen(f"https://www.law.go.kr/LSW/precInfoR.do?precSeq={raw['prec_id']}", timeout=60) as r:
        page = re.sub(r"\s", "", html.unescape(re.sub(r"<[^>]+>", "", r.read().decode())))
    for text in [*issues, *paragraphs]:
        if re.sub(r"\s", "", text) not in page:
            raise ValueError(f"{number}: 공식 화면에 없는 글: {text[:60]}")
    return dict(
        id=item["id"],
        kind="판례",
        title=clean(raw["사건명"]),
        date=datetime.datetime.strptime(raw["선고일자"], "%Y%m%d").date().isoformat(),
        court=raw["법원명"],
        gist=gist,
        url=f"https://www.law.go.kr/precInfoP.do?precSeq={raw['prec_id']}",
    )


if __name__ == "__main__":
    new = {x["id"]: add(x) for x in json.loads(ADDITIONS.read_text(encoding="utf-8"))}
    rows = [c for c in json.loads(OUT.read_text(encoding="utf-8")) if c["id"] not in new] + list(new.values())
    OUT.write_text(json.dumps(sorted(rows, key=lambda c: c["id"]), ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(f"{len(new)}건을 넣음, 모두 {len(rows)}건 → {OUT}")
