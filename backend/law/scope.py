"""인용한 조문이 어디까지 적용되는지 알리는 말. 조문의 글자로 확실히 가를 수 있는 것만 붙인다.

- 근로기준법: 상시 4명 이하 사업장에 적용되지 않는 조·항. 시행령 별표 1로 판정한다.
- 상가건물 임대차보호법: 보증금이 큰 상가에 적용되지 않는 조문. 제2조제3항으로 판정한다.
- 기간제 및 단시간근로자 보호 등에 관한 법률: 4명 이하에 적용되는 조문을 정한 시행령이 자료에 없어, 일부만 적용된다고만 알린다.
근로기준법과 상가건물 임대차보호법의 시행령은 가리키는 본법의 판정을 따른다.
"""

import re
import unicodedata
from functools import lru_cache

from backend.law.corpus import load_articles
from backend.law.quote import paragraphs

NUMBER = r"제(\d+)조(?:의(\d+))?"
# "제15조", "제1조부터 제13조까지", "제65조제1항·제3항"
APPLIED = re.compile(rf"{NUMBER}(?:부터 {NUMBER}까지|((?:[ㆍ·]?제\d+항)+))?")
# 벌칙에 붙은 "(… 적용되는 규정을 위반한 경우로 한정한다)"
LIMITED = re.compile(r"의 규정\([^)]*위반한 경우로 한정한다\)")
# 시행령의 "법 제7조의2제1호에서". "같은 법 제3조", "「민법」 제3조"는 다른 법이다
PARENT = re.compile(rf"(?<![가-힣」])(?<!같은 )법 ?{NUMBER}(?:제(\d+)항)?")
# 제34조(퇴직급여)처럼 다른 법에 맡길 뿐인 조문. 별표 1에 없어도 그 다른 법은 4명 이하 사업장에 적용될 수 있다
HANDS_OVER = re.compile(r"관하여는 「[^」]+」(?:이|에서) 정하는 (?:대로|바에) 따른다")

LABOR, SHOP, FIXED_TERM = "근로기준법", "상가건물 임대차보호법", "기간제 및 단시간근로자 보호 등에 관한 법률"
# 상가 세입자의 권리와 기한을 정한 조문. 위원회나 벌칙 같은 나머지는 보증금과 견주기 어려워 붙이지 않는다
SHOP_RIGHTS = {(5, 0), (6, 0), (9, 0), (11, 0), (12, 0), (14, 0)}
# 벌칙이나 적용 범위에 늘어놓은 조항: "제53조제1항ㆍ제2항, 같은 조 제4항", "제78조부터 제80조까지". 「민법」 제767조는 뺀다
LISTED = re.compile(rf"(?<!」 )(?<!」){NUMBER}|제(\d+)항|(부터)")

Number = tuple[int, int]  # 조, 의


@lru_cache
def _titles(law: str) -> dict[Number, str]:
    found = ((re.fullmatch(NUMBER, a.article), a.title) for a in load_articles() if a.law == law)
    return {(int(m[1]), int(m[2] or 0)): title for m, title in found if m}


def _listed(text: str, law: str) -> set[tuple[Number, int]]:
    """글이 늘어놓은 (조, 항). 항이 적혀 있지 않으면 0이다. 앞에 조가 없는 "제1항"은 그 조문 자신을 가리키므로 뺀다."""
    out: set[tuple[Number, int]] = set()
    number, item, through = None, 0, False
    for m in LISTED.finditer(text):
        if m[4]:
            through = number is not None
        elif m[1]:
            first, number, item = number, (int(m[1]), int(m[2] or 0)), 0
            if through:
                out |= {(n, 0) for n in _titles(law) if first < n < number}
            out.add((number, 0))
            through = False
        elif number:
            if not item:
                out.discard((number, 0))
            first, item = item, int(m[3])
            out |= {(number, n) for n in range(first if through else item, item + 1)}
            through = False
    return out


@lru_cache
def _annex() -> list[tuple[Number, Number, set[int], bool]]:
    """(첫 조, 끝 조, 항들, 적용되는 규정을 어긴 때로 한정하는지). 항이 적혀 있지 않으면 조 전체다."""
    text = next(a.text for a in load_articles() if a.id == "근로기준법 시행령 별표 1")
    out = []
    for m in APPLIED.finditer(text):
        first = int(m[1]), int(m[2] or 0)
        last = (int(m[3]), int(m[4] or 0)) if m[3] else first
        items = {int(n) for n in re.findall(r"제(\d+)항", m[5] or "")}
        out.append((first, last, items, bool(LIMITED.match(text, m.end()))))
    return out


def _rows(number: Number) -> list[tuple[set[int], bool]]:
    return [(items, limited) for first, last, items, limited in _annex() if first <= number <= last]


def _applies(number: Number, item: int) -> bool:
    """항을 모르면(0) 일부 항만 적용되는 조도 적용되는 것으로 본다."""
    return any(not items or not item or item in items for items, _ in _rows(number))


def _item(paragraph: str) -> int:
    """①이면 1. 항이 나뉘지 않은 조문이면 0."""
    return int(unicodedata.numeric(paragraph.strip()[0], 0))


def _parents(paragraph: str) -> list[tuple[Number, int]]:
    """시행령의 한 항이 가리키는 본법의 (조, 항). 사람 수를 세는 규정(근로기준법 시행령 제7조의2)은 적용 여부를 정하는 것이라 뺀다."""
    found = [((int(m[1]), int(m[2] or 0)), int(m[3] or 0)) for m in PARENT.finditer(paragraph)]
    return [] if "적용 여부" in paragraph else found


def _name(id: str, items: set[int]) -> str:
    return id + "·".join(f"제{n}항" for n in sorted(items) if n)


def _lost(number: Number, item: int) -> str:
    """벌칙이 든 조항 가운데 4명 이하 사업장에서 빠지는 것의 이름. 빠지지 않으면 ""."""
    applied = set().union(*(items for items, _ in _rows(number)))
    if not _rows(number):
        items = set()  # 조 전체가 적용되지 않는다
    elif not applied:
        return ""
    else:
        text = next(a.text for a in load_articles() if a.id == f"{LABOR} {_article(number)}")
        items = ({item} if item else {_item(p) for p in paragraphs(text)}) - applied
        if not items:
            return ""
    return f"{_name(_article(number), items)}({_titles(LABOR)[number]})"


def _article(number: Number) -> str:
    return f"제{number[0]}조" + (f"의{number[1]}" if number[1] else "")


def _penalty(id: str, quoted: list[str]) -> str:
    listed = [_listed(p, LABOR) for p in quoted]
    if not all(listed) or any(limited for refs in listed for number, _ in refs for _, limited in _rows(number)):
        # "이 법을 위반한 사실", "제107조의 위반행위"처럼 조항이 적혀 있지 않다
        return f"상시 근로자 4명 이하인 사업장에서는 그 사업장에 적용되는 규정을 어긴 때에만 이 벌칙({id})이 적용됩니다."
    refs = sorted(set().union(*listed))
    lost = list(dict.fromkeys(name for ref in refs if (name := _lost(*ref))))
    if not lost:
        return ""
    if not any(_applies(*ref) for ref in refs):
        return f"상시 근로자 4명 이하인 사업장에는 이 규정({id})이 적용되지 않습니다."
    return f"상시 근로자 4명 이하인 사업장에는 이 벌칙({id}) 가운데 {', '.join(lost)}를 어긴 부분이 적용되지 않습니다."


def _labor(id: str, number: Number, quoted: list[str]) -> str:
    rows = _rows(number)
    if any(limited for _, limited in rows):
        return _penalty(id, quoted)
    left = {_item(p) for p in quoted if not _applies(number, _item(p)) and not HANDS_OVER.search(p)}
    if not left:
        return ""
    name = _name(id, left if rows else set())  # 일부 항만 적용되면 항을 적는다
    return f"상시 근로자 4명 이하인 사업장에는 이 규정({name})이 적용되지 않습니다."


def _labor_decree(id: str, quoted: list[str]) -> str:
    left = {_item(p) for p in quoted if (parents := _parents(p)) and not any(_applies(*parent) for parent in parents)}
    return f"상시 근로자 4명 이하인 사업장에는 이 규정({_name(id, left)})이 적용되지 않습니다." if left else ""


def _shop(id: str, numbers: list[Number]) -> str:
    text = next(a.text for a in load_articles() if a.id == f"{SHOP} 제2조")
    kept = next(p for p in paragraphs(text) if "초과하는 임대차에 대하여도 적용한다" in p)
    capped = SHOP_RIGHTS - {n for n, _ in _listed(kept, SHOP)}
    if not numbers or not capped.issuperset(numbers):
        return ""
    return (
        "보증금(월세가 있으면 월세의 100배를 더한 금액)이 시행령 제2조에서 정한 금액을 넘는 상가에는 "
        f"이 규정({id})이 적용되지 않습니다."
    )


def scope_note(id: str, quoted: list[str]) -> str:
    """인용한 항들이 적용되지 않는 곳이 있으면 그것을 알리는 말."""
    if not (m := re.fullmatch(rf"(.+?)( 시행령)? {NUMBER}", id)):
        return ""
    law, decree, number = m[1], m[2], (int(m[3]), int(m[4] or 0))
    if law == LABOR:
        return _labor_decree(id, quoted) if decree else _labor(id, number, quoted)
    if law == SHOP:
        return _shop(id, [n for p in quoted for n, _ in _parents(p)] if decree else [number])
    if law == FIXED_TERM and not decree and number != (3, 0):  # 제3조가 적용 범위다
        return f"{law}은 상시 근로자 5명 이상인 사업장에 적용되고, 4명 이하인 사업장에는 일부 규정만 적용됩니다."
    return ""
