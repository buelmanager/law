"""현행 조문을 법제처 공식 원문에서 받아 corpus/articles.json 을 만든다.

  fetch:  python tools/corpus/fetch_laws.py fetch --base <기존 articles.json>
  verify: python tools/corpus/fetch_laws.py verify --base <기존 articles.json> [--sample 200] [--fix]

받은 원본은 tools/corpus/.cache/ 에 남아 끊겨도 이어서 받는다. 새로 받으려면 그 폴더를 지운다.
"""

import argparse
import datetime
import hashlib
import html
import json
import random
import re
import time
import urllib.request
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "corpus" / "articles.json"
CACHE = Path(__file__).resolve().parent / ".cache"
URL = "https://www.law.go.kr/lawmcp"
TODAY = datetime.date.today().strftime("%Y%m%d")
SEED = 1225

# 법령 전체를 다시 받는 법
WHOLE = {
    "근로기준법": "노동",
    "근로자퇴직급여 보장법": "노동",
    "전세사기피해자 지원 및 주거안정에 관한 특별법": "임대차",
    "할부거래에 관한 법률": "소비자",
    "도로교통법": "교통",
}

# 필요한 조문만 받는 법 (고른 이유는 corpus/README.md)
PARTIAL = [
    ("민법", "노동", "655 656 657 658 659 660 661 662 663"),
    ("민법", "임대차", "283 610 615 616 617"),
    ("민법", "공통", "536"),
    ("민법", "소비자", "664 665 666 667 668 669 670 671 672 673 674"),
    ("민법", "소비자", "674의2 674의3 674의4 674의5 674의6 674의7 674의8 674의9"),
    ("특정범죄 가중처벌 등에 관한 법률", "교통", "5의3 5의10 5의11 5의13"),
    (
        "자동차관리법",
        "소비자",
        "6 8의2 12 31 31의2 47의2 47의3 47의4 47의5 47의6 57 58 58의3 58의4 58의6 59 65 65의2 69의2 71 74의2",
    ),
    (
        "고용보험법 시행령",
        "노동",
        "3 3의3 60 61 62 62의2 63 64 65 68 69 70 71 71의2 75 80 84 85 86"
        " 94 95 95의3 98 100 101 104의2 104의4 104의5 104의8 104의11 104의15",
    ),
    ("고용보험법 시행규칙", "노동", "101"),
    ("근로기준법 시행규칙", "노동", "4"),
    ("민사집행법", "임대차", "84 88 148 154"),
    ("민간임대주택에 관한 특별법", "임대차", "44 44의2 45"),
    ("민간임대주택에 관한 특별법 시행령", "임대차", "35"),
    ("임금채권보장법 시행령", "노동", "5 7 9"),
    ("체육시설의 설치ㆍ이용에 관한 법률", "소비자", "22"),
    ("체육시설의 설치ㆍ이용에 관한 법률 시행령", "소비자", "21의3"),
    ("할부거래에 관한 법률 시행령", "소비자", "6"),
    ("방문판매 등에 관한 법률 시행령", "소비자", "13"),
    ("자동차손해배상 보장법 시행규칙", "교통", "6"),
    (
        "산업재해보상보험법 시행령",
        "노동",
        "2 21 23 24 27 28 30 31 32 33 34 35 35의2 36 38 48 49 53 59 61 66 76 83의5 83의10 96 105",
    ),
]

# 조문이 "별표와 같다"로 넘긴 내용 중 답에 꼭 필요한 별표
ANNEXES = [
    ("근로기준법 시행령", "노동", "1"),
    ("근로기준법 시행규칙", "노동", "1"),
    ("고용보험법 시행규칙", "노동", "2"),
    ("체육시설의 설치ㆍ이용에 관한 법률 시행령", "소비자", "3의2"),
    ("도로교통법 시행규칙", "교통", "28"),
]

# 도구가 긴 별표는 앞부분만 준다. 온전히 온 곳만 잘라 쓴다: (첫 줄, 쓰지 않을 첫 줄의 앞머리, 제목에 붙일 말)
EXCERPTS = {
    ("도로교통법 시행규칙", "28"): ("2. 취소처분 개별기준", "┃4 ", "(취소처분 개별기준 1~3의2번만)"),
}

# 언제부터, 누구에게 적용되는지를 정한 부칙: (법, 분야, 공포번호, 필요한 조)
ADDENDA = [
    ("자동차손해배상 보장법 시행령", "교통", "36572", "1 2 3"),
    ("근로기준법", "노동", "20520", "1 2 5"),
    ("임금채권보장법", "노동", "21376", "1 2"),
    ("전세사기피해자 지원 및 주거안정에 관한 특별법", "임대차", "19425", "1 2 4"),
    ("전세사기피해자 지원 및 주거안정에 관한 특별법", "임대차", "20956", "2"),
    ("전세사기피해자 지원 및 주거안정에 관한 특별법", "임대차", "21634", "1 5"),
]

# 별표 원문은 줄 너비에 맞춰 낱말 중간에서도 줄이 바뀐다. 붙여야 하는 곳(앞줄 끝, 뒷줄 처음)만 적고 나머지는 띄운다.
SPLIT_WORDS = set(
    "제20조부|터 제|35조부터 제49|조까지의 제6|장까지, 제공|하여 경|우 근로조건|보다 감|축이 관|련된 않|아 육|아, 사|업주가 법|령에서"
    " 근로자|도"
    " 금|액을 제22조|제1항제4호 해당|하는 시|작되는 시작하|는 보|증금은"
    " 일련|번호 적용법조|(도로교통법) 구|호조치를 하|다가 상|태에서 음|주측정방해행위를 상태|에서 이유|가".split()
)

_session: dict[str, str] = {}
_ready = False
_last = 0.0


def _rpc(method: str, params: dict | None = None, notify: bool = False) -> dict | None:
    global _last
    time.sleep(max(0.0, _last + 0.05 - time.monotonic()))
    msg: dict = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        msg["params"] = params
    if not notify:
        msg["id"] = 1
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", **_session}
    try:
        with urllib.request.urlopen(urllib.request.Request(URL, json.dumps(msg).encode(), headers), timeout=60) as r:
            if r.headers.get("mcp-session-id"):
                _session["mcp-session-id"] = r.headers["mcp-session-id"]
            text = r.read().decode()
    finally:
        _last = time.monotonic()
    for line in text.splitlines():
        if line.startswith("data:"):
            return json.loads(line[5:])
    return json.loads(text) if text.strip() else None


def _connect() -> None:
    global _ready
    _session.clear()
    info = {"name": "generic-client", "version": "0"}
    _rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": info})
    _rpc("notifications/initialized", notify=True)
    _ready = True


def call(tool: str, want: str, **args) -> dict:
    """도구를 부르고 결과를 캐시에 남긴다. want 칸도 없고 "없음"도 아니면 실패로 보고 3회까지 다시 한다."""
    global _ready
    key = hashlib.sha1(json.dumps([tool, args], ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    path = CACHE / f"{key}.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    for attempt in range(3):
        try:
            if not _ready:
                _connect()
            data = json.loads(_rpc("tools/call", {"name": tool, "arguments": args})["result"]["content"][0]["text"])
            if want not in data and data.get("결과") != "없음":
                raise ValueError(str(data)[:200])
            break
        except Exception as e:
            if attempt == 2:
                raise RuntimeError(f"{tool} {args}: {e}") from e
            _ready = False
            time.sleep(2 * (attempt + 1))
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


def _lines(raw: dict) -> list[str]:
    """항·호·목을 순서대로 한 줄씩. 호는 두 칸, 목은 네 칸 들여 쓴다."""
    out = []
    for hang in raw.get("항") or []:
        out.append(hang["내용"].strip())
        for ho in hang.get("호") or []:
            out.append("  " + ho["내용"].strip())
            out += ["    " + mok["내용"].strip() for mok in ho.get("목") or []]
    return [x for x in out if x.strip()]


def body(raw: dict) -> str:
    """공식 응답에서 조문 번호와 제목만 뗀 본문. 제목은 `제목` 칸과 똑같은 글자만 지운다."""
    head = raw["조문"] + (f"({raw['제목']})" if raw["제목"] else "")
    if not raw["본문"].startswith(head):
        raise ValueError(f"제목이 본문 첫머리와 다르다: {head} / {raw['본문'][:80]}")
    return "\n".join([x for x in [raw["본문"][len(head):].strip()] if x] + _lines(raw))


def _join(a: str, b: str) -> str:
    return a + ("" if f"{a.split()[-1]}|{b.split()[0]}" in SPLIT_WORDS else " ") + b


def _cells(table: list[str]) -> list[str]:
    """표의 칸을 시작하는 줄 순서로, 같은 줄에서는 왼쪽부터. 여러 줄에 걸친 칸은 잇되 ○와 1)은 새 줄로 둔다."""
    width = len(re.findall("[─━]+", table[0]))
    cells: list[tuple[int, int, list[str]]] = []
    opened: dict[int, list[str]] = {}
    for i, line in enumerate(table):
        parts = [x.strip() for x in re.split("[│┃┌-╿]", line)[1:-1]]
        if len(parts) != width:
            raise ValueError(f"칸 수가 다른 표: {line}")
        for col, part in enumerate(parts):
            if re.fullmatch("[─━]+", part):
                opened.pop(col, None)
            elif not part:
                continue
            elif col not in opened:
                opened[col] = [part]
                cells.append((i, col, opened[col]))
            elif re.match(r"○|\d+\) ", part):
                opened[col].append(part)
            else:
                opened[col][-1] = _join(opened[col][-1], part)
    return [x for _, _, lines in sorted(cells, key=lambda c: c[:2]) for x in lines]


def annex_lines(raw: dict, excerpt: tuple[str, str, str] | None = None) -> list[str]:
    """별표 본문에서 법령명·제목 줄을 뗀 줄들. excerpt 가 있으면 그 부분만."""
    first, *lines = [x.strip() for x in raw["본문"].split("\n") if x.strip()]
    if not first.startswith("■") or f"[{raw['별표']}]" not in first or lines[0] != raw["제목"]:
        raise ValueError(f"별표 첫머리가 다르다: {first} / {lines[0]}")
    if excerpt:
        start, stop, _ = excerpt
        lines = lines[lines.index(start) :]
        return lines[: next(i for i, x in enumerate(lines) if x.startswith(stop))]
    if raw["실린줄수"] != raw["전체줄수"]:
        raise ValueError(f"별표가 일부만 왔다: {raw['별표']} {raw['제목']}")
    return lines[1:]


def annex_text(raw: dict, excerpt: tuple[str, str, str] | None = None) -> str:
    """줄 너비 때문에 끊긴 줄을 잇는다. 표는 칸마다 한 줄, 목은 두 칸 들여 쓴다."""
    out: list[str] = []
    table: list[str] = []
    fresh = True  # 표나 "비고" 다음 줄은 앞줄에 잇지 않는다
    for line in [*annex_lines(raw, excerpt), ""]:
        if re.match("[─-╿]", line):
            table.append(line)
            continue
        if table:
            out += _cells(table)
            table, fresh = [], True
        if not line:
            break
        if fresh or line == "비고" or re.match(r"\d+(의\d+)?\. ", line):
            out.append(line)
        elif re.match(r"[가-하]\. ", line):
            out.append("  " + line)
        else:
            out[-1] = _join(out[-1], line)
        fresh = line == "비고"
    return "\n".join(out)


def _gone(raw: dict) -> bool:
    """효력이 없는 조문: 삭제됐거나, 다른 번호로 옮겨 가 본문이 빈 것."""
    return "삭제" in raw or not body(raw)


def norm(s: str) -> str:
    """대조용: 공백과 개정 표시(<개정 2010.6.4>, [본조신설 2019.1.15])만 뺀다."""
    s = re.sub(r"<[가-힣\s]*\d{4}\.[\d.,\s]*>|\[[가-힣\s]*\d{4}\.[\d.,\s]*\]", "", s)
    return re.sub(r"\s", "", s)


def _day(s: str) -> str:
    return f"{s[:4]}-{s[4:6]}-{s[6:]}"


def _number(article: str) -> tuple[int, int]:
    m = re.fullmatch(r"제(\d+)조(?:의(\d+))?", article)
    return int(m[1]), int(m[2] or 0)


def _is_annex(article: str) -> bool:
    return article.startswith("별표 ")


def _is_addendum(article: str) -> bool:
    return article.startswith("부칙 ")


def _place(article: str) -> tuple:
    """한 법 안의 순서: 조문, 별표, 부칙."""
    if _is_annex(article) or _is_addendum(article):
        return (1 + _is_addendum(article), *map(int, re.findall(r"\d+", article)))
    return (0, *_number(article))


def fetch_annex(law: str, no: str, category: str) -> dict:
    got = call("get_attached_form", "별표", law_name=law, no=no)
    (raw,) = got["별표"]
    if got["법령명"] != law or raw["별표"] != f"별표 {no}":
        raise ValueError(f"다른 별표가 왔다: {law} 별표 {no} → {got['법령명']} {raw['별표']}")
    excerpt = EXCERPTS.get((law, no))
    return dict(
        id=f"{law} {raw['별표']}",
        law=law,
        article=raw["별표"],
        title=raw["제목"] + (excerpt[2] if excerpt else ""),
        text=annex_text(raw, excerpt),
        enforce=_day(got["시행일자"]),
        category=category,
        deleted=False,
        url=raw["별표주소"],
    )


def fetch_article(law: str, article: str, category: str) -> dict:
    no, branch = _number(article)
    raw = call("get_article", "본문", law_name=law, no=no, **({"branch": str(branch)} if branch else {}))
    if raw["법령명"] != law or raw["조문"] != article:
        raise ValueError(f"다른 조문이 왔다: {law} {article} → {raw['법령명']} {raw['조문']}")
    slug = law.replace(" ", "").replace("ㆍ", "·")
    return dict(
        id=f"{law} {article}",
        law=law,
        article=article,
        title=raw["제목"],
        text=body(raw),
        enforce=_day(raw["시행일자"]),
        category=category,
        deleted=_gone(raw),
        url=f"https://www.law.go.kr/법령/{slug}/{article}",
    )


def _in_force(law: str, date: str = TODAY) -> dict | None:
    """그날 시행 중이던 판. 아직 없던 법이면 None."""
    return call("get_law_as_of_date", "안내", law_name=law, no="1", date=date).get("적용버전")


def _addendum(law: str, number: str, attempt: str = "") -> tuple[str, dict[str, str]]:
    """오늘 시행본의 공식 법령 화면에서 부칙 하나를 읽어 (제목, {조: 본문})으로. 부칙을 통째로 주는 도구는 없다."""
    now = _in_force(law)
    path = CACHE / f"page-{now['mst']}-{now['ef_yd']}{attempt}.html"
    if not path.exists():
        time.sleep(0.5)
        url = f"https://www.law.go.kr/LSW/lsInfoR.do?lsiSeq={now['mst']}&efYd={now['ef_yd']}&chrClsCd=010202&urlMode=lsInfoP&ancYnChk=0"
        with urllib.request.urlopen(url, timeout=60) as r:
            path.write_bytes(r.read())
    page = path.read_text(encoding="utf-8")

    def plain(s: str) -> str:
        return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", s))).strip()

    (head,) = re.finditer(rf'<span class="sfon">(&lt;[^&]*제{number}호[^&]*&gt;)</span>', page)
    end = page.find('<div class="pgroup">', head.end())
    parts: dict[str, str] = {}
    for x in re.findall(r'<p class="pty3_dep\d"[^>]*>(.*?)</p>', page[head.end() : end if end > 0 else None], re.S):
        line = plain(x)
        if m := re.match(r"제(\d+)조\(", line):
            jo = m[1]
            parts[jo] = line
        else:
            indent = "  " if re.match(r"\d+\. ", line) else "    " if re.match(r"[가-하]\. ", line) else ""
            parts[jo] += f"\n{indent}{line}"
    return f"부칙 {plain(head[1])}", parts


def fetch_addendum(law: str, number: str, wanted: str, category: str, attempt: str = "") -> dict:
    title, parts = _addendum(law, number, attempt)
    article = f"부칙 제{number}호"
    return dict(
        id=f"{law} {article}",
        law=law,
        article=article,
        title=title,
        text="\n".join(parts[n] for n in wanted.split()),
        enforce=_day(_in_force(law)["ef_yd"]),
        category=category,
        deleted=False,
        url=f"https://www.law.go.kr/법령/{law.replace(' ', '').replace('ㆍ', '·')}/부칙",
    )


def list_articles(law: str) -> list[str]:
    names: list[str] = []
    while True:
        page = call("get_article_list", "조문목록", law_name=law, offset=len(names))
        names += [x["조문"] for x in page["조문목록"]]
        if not page["조문목록"] or len(names) >= page["조문수"]:
            return names


def fetch(rows: list[dict]) -> list[dict]:
    plan = [(law, a, cat) for law, cat in WHOLE.items() for a in list_articles(law)]
    for law, cat, numbers in PARTIAL:
        for n in numbers.split():
            no, _, branch = n.partition("의")
            plan.append((law, f"제{no}조" + (f"의{branch}" if branch else ""), cat))
    new = {}
    for law, article, cat in plan:
        row = fetch_article(law, article, cat)
        new[row["id"]] = row
        if len(new) % 50 == 0:
            print(f"{len(new)}/{len(plan)}", flush=True)
    for row in [
        *(fetch_annex(law, no, cat) for law, cat, no in ANNEXES),
        *(fetch_addendum(law, number, wanted, cat) for law, cat, number, wanted in ADDENDA),
    ]:
        new[row["id"]] = row
    rows = [r for r in rows if r["law"] not in WHOLE and r["id"] not in new] + list(new.values())
    order = {law: i for i, law in enumerate(dict.fromkeys(r["law"] for r in rows))}
    return sorted(rows, key=lambda r: (order[r["law"]], _place(r["article"])))


def _verify_annex(r: dict) -> bool:
    """기준일 조회는 별표를 주지 않는다. 오늘 시행본의 번호(mst)를 거기서 얻어, 그 판의 별표를 다시 받아 견준다.

    표 테두리와 공백을 뺀 글자가 하나도 빠지거나 더해지지 않았고, 다시 옮긴 글이 같아야 한다.
    칸을 옮긴 순서와 띄어쓰기는 견주지 못한다. 다르면 --fix 로도 고치지 않는다.
    """
    now = _in_force(r["law"])
    no = r["article"].removeprefix("별표 ")
    excerpt = EXCERPTS.get((r["law"], no))
    (raw,) = call("get_attached_form", "별표", mst=now["mst"], ef_yd=now["ef_yd"], no=no)["별표"]
    official = Counter(norm(re.sub("[─-╿]", "", "".join(annex_lines(raw, excerpt)))))
    title = raw["제목"] + (excerpt[2] if excerpt else "")
    same = Counter(norm(r["text"])) == official and (r["title"], r["text"]) == (title, annex_text(raw, excerpt))
    return same and r["enforce"] == _day(now["ef_yd"])


def _verify_addendum(r: dict) -> bool:
    """공식 화면을 다시 받아 견준다. 적용례·경과조치 조는 기준일 조회가 뽑아 주는 글과도 견준다."""
    number = re.search(r"\d+", r["article"])[0]
    (wanted,) = [w for law, _, n, w in ADDENDA if (law, n) == (r["law"], number)]
    if fetch_addendum(r["law"], number, wanted, r["category"], attempt="-verify") != r:
        return False
    y, m, d = map(int, re.findall(r"\d+", r["title"].split("호, ")[1]))
    before = (datetime.date(y, m, d) - datetime.timedelta(days=1)).strftime("%Y%m%d")
    got = call("get_law_as_of_date", "안내", law_name=r["law"], no="1", date=before)
    also = []
    for x in (got.get("부칙_적용례_경과조치") or {}).get("발췌") or []:
        jo = re.match(r"제(\d+)조", x["내용"])[1]
        if x["공포번호"] == number and jo in wanted.split():
            if norm(x["내용"]) not in norm(r["text"]):
                return False
            also.append(f"제{jo}조")
    print(f"부칙 {r['id']}: 두 도구로 확인한 조 {', '.join(also) or '없음'}", flush=True)
    return True


def verify(rows: list[dict], sample: int | None, include: list[str], fix: bool) -> int:
    """받을 때와 다른 도구(기준일 조회)로 오늘 시행 중인 원문을 다시 받아, 번호·제목·본문을 통째로 견준다."""
    live = [r for r in rows if not r["deleted"]]
    picked = [r for r in live if r["id"] in set(include)]
    if len(picked) != len(set(include)):
        raise ValueError("--include 에 자료에 없는 조문이 있다")
    if sample is not None:
        rest = [r for r in live if r["id"] not in set(include)]
        live = picked + random.Random(SEED).sample(rest, sample - len(picked))
    bad = dates = 0
    for i, r in enumerate(live, 1):
        if _is_annex(r["article"]) or _is_addendum(r["article"]):
            if not (_verify_annex if _is_annex(r["article"]) else _verify_addendum)(r):
                bad += 1
                print(f"다름 {r['id']} (fetch 로 다시 받을 것)", flush=True)
            continue
        no, branch = _number(r["article"])
        got = call(
            "get_law_as_of_date", "조문_원문", law_name=r["law"], no=f"{no}의{branch}" if branch else str(no), date=TODAY
        )
        if got.get("결과") == "없음":  # 공포만 되고 아직 시행 전이거나, 없어진 조문
            bad += 1
            print(f"오늘 시행 중인 원문에 없음 {r['id']}", flush=True)
            if fix:
                rows.remove(r)
            continue
        raw = got["조문_원문"]
        official = norm("\n".join([raw["본문"], *_lines(raw)]))
        mine = norm(r["article"] + (f"({r['title']})" if r["title"] else "") + r["text"])
        if got["법령명"] != r["law"] or mine != official or _gone(raw):  # 견주는 것은 시행 중인 행뿐이다
            bad += 1
            at = next((k for k, (a, b) in enumerate(zip(mine, official)) if a != b), min(len(mine), len(official)))
            print(f"다름 {r['id']}\n  자료 {mine[max(0, at - 15):at + 40]}\n  원문 {official[max(0, at - 15):at + 40]}", flush=True)
            if fix:
                r.update(title=raw["제목"], text=body(raw), deleted=_gone(raw))
        if r["enforce"] != _day(raw["시행일자"]):
            dates += 1
            print(f"시행일 다름 {r['id']} {r['enforce']} → {raw['시행일자']}", flush=True)
            if fix:
                r["enforce"] = _day(raw["시행일자"])
        if i % 100 == 0:
            print(f"{i}/{len(live)}", flush=True)
    print(f"대조 {len(live)} · 본문 불일치 {bad} · 시행일 불일치 {dates}")
    return bad + dates


def save(rows: list[dict]) -> None:
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(rows, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("mode", choices=["fetch", "verify"])
    p.add_argument("--base", type=Path, default=OUT, help="바탕 자료 (기본: corpus/articles.json)")
    p.add_argument("--sample", type=int, help="무작위로 고를 조문 수 (없으면 전부)")
    p.add_argument("--include", type=Path, help="반드시 넣을 조문 id 목록 파일 (한 줄에 하나)")
    p.add_argument("--fix", action="store_true", help="다른 조문을 공식 원문으로 고쳐 저장")
    a = p.parse_args()
    rows = json.loads(a.base.read_text(encoding="utf-8"))
    if a.mode == "fetch":
        rows = fetch(rows)
        save(rows)
        print(f"저장 {len(rows)} (유효 {sum(not r['deleted'] for r in rows)})")
        return
    include = a.include.read_text(encoding="utf-8").split("\n") if a.include else []
    left = verify(rows, a.sample, [x for x in include if x], a.fix)
    if a.fix:
        save(rows)
    raise SystemExit(1 if left and not a.fix else 0)


if __name__ == "__main__":
    main()
