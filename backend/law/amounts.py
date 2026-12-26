"""문장의 수가 근거에 있는지 보기.

같은 표기만 같은 수로 본다("석 달"과 "3개월"은 같고, "한 달"과 "30일"은 다르다).
수를 뜻하지만 읽을 수 없는 말(서너 달, 갑절, 이튿날)이 있으면 근거에 없는 것으로 친다.
"""

import re
import unicodedata

_SCALE = {"십": 10, "백": 100, "천": 1000, "만": 10**4, "억": 10**8}
_SINO = "일이삼사오육칠팔구"
_ONES = {"하나": 1, "한": 1, "둘": 2, "두": 2, "셋": 3, "세": 3, "석": 3, "넷": 4, "네": 4, "넉": 4, "다섯": 5, "여섯": 6, "일곱": 7, "여덟": 8, "아홉": 9}
_TENS = {"열": 10, "스물": 20, "스무": 20, "서른": 30, "마흔": 40, "쉰": 50, "예순": 60, "일흔": 70, "여든": 80, "아흔": 90}
_DAYS = {"하루": 1, "이틀": 2, "사흘": 3, "나흘": 4, "닷새": 5, "엿새": 6, "이레": 7, "여드레": 8, "아흐레": 9, "열흘": 10, "보름": 15}
_UNITS = {
    "개월": "월", "월": "월", "달": "월", "년": "년", "주일": "주", "주": "주", "일": "일", "날": "일", "시간": "시간", "분": "분",
    "명": "명", "인": "명", "사람": "명", "세": "세", "살": "세", "번": "회", "회": "회", "차례": "회",
    "퍼센트": "%", "프로": "%", "%": "%", "원": "원", "배": "배", "기": "기", "조": "조", "항": "항", "호": "호",
}  # fmt: skip


def _any(words) -> str:
    return "|".join(sorted(words, key=len, reverse=True))


_UNIT = _any(_UNITS)
# 단위 뒤에 와도 되는 말. "이 주택", "사회 통념"의 주·회를 단위로 읽지 않는다.
_END = r"(?![가-힣])|(?=이내|이상|이하|이고|이며|이나|이라|이[ ,.]|[은는을를의에로도만씩간치내]|안|동안|전|후|뒤|마다|까지|부터|정도|미만|초과|보다|분[의을 ]|[과와가])"
_DIGITS = r"\d+(?:,\d{3})*(?:\.\d+)?"
_VALUE = rf"{_DIGITS}(?:[십백천만억]+(?: ?{_DIGITS}(?=[십백천만억]))?)*"
_START = r"(?<![가-힣\d.,])"

_FRACTION = re.compile(rf"({_VALUE})\s*분의\s*({_VALUE})")
_PLAIN = re.compile(rf"({_VALUE})\s*({_UNIT})?")
_KOREAN = re.compile(
    rf"{_START}(?!이 일[은을로의도])(?:"
    rf"(?P<sino>[영공점{_SINO}십백천만억]{{2,}}|만(?=\s?원)|[{_SINO}](?=\s?(?:개월|월|년|주|일|시간|배|퍼센트|프로|%))|[십백천])\s?(?P<unit>{_UNIT})(?:{_END})"
    rf"|(?P<day>일주일|{_any(_DAYS)})"
    rf"|(?P<native>(?:{_any(_TENS)})(?:{_any(_ONES)})?(?=\s?(?:{_UNIT}|[가-힣]))|(?:{_any(_ONES)}))\s?(?P<counted>개월|달|주일|주|날|시간|명|사람|살|번|차례|배|분|가지)(?:{_END}|(?=째))"
    rf")"
)
_UNREADABLE = re.compile(
    rf"{_START}(?:(?:한두|두세|두서너|서너|너덧|너댓|네댓|대여섯|예닐곱|일고여덟|여남은|몇|수십|수백|수천)\s?[가-힣]"
    rf"|이튿날|사흗날|갑절|곱절|곱(?=[을은이의 ])|절반|반\s?(?:년|달|값)|초하루|그믐"
    rf"|(?:{_any([*_TENS, *(w for w in _ONES if len(w) > 1)])})(?:{_any(_ONES)})?\s[가-힣]"
    rf"|(?:두|석|넉)\s[가-힣]|(?:세|네)\s(?:곱|갑절))"
    rf"|[A-Za-z]{{2,}}\s?(?:{_UNIT})(?:{_END})"
)


def _value(text: str) -> float:
    total = section = 0.0
    number = None
    for token in re.findall(rf"{_DIGITS}|[십백천만억]", text):
        scale = _SCALE.get(token)
        if scale is None:
            number = float(token.replace(",", ""))
        elif scale < 10**4:
            section += (1 if number is None else number) * scale
            number = None
        else:
            total += (section + (number or 0) or 1) * scale
            section, number = 0.0, None
    return total + section + (number or 0)


def _read(text: str) -> tuple[set[tuple[float, str]], str]:
    """(읽은 수, 읽은 자리를 비운 글)."""
    found = set()

    def add(value: float, unit: str | None) -> str:
        found.add((value, _UNITS.get(unit or "", unit or "")))
        return " , "

    def korean(m: re.Match) -> str:
        if day := m["day"]:
            return add(1, "주") if day == "일주일" else add(_DAYS[day], "일")
        if sino := m["sino"]:
            if re.search(rf"[영공점]|[{_SINO}]{{2}}", sino):  # 영점오, 이삼
                return m[0]
            return add(_value(sino.translate(str.maketrans(_SINO, "123456789"))), m["unit"])
        tens = next((t for t in _TENS if m["native"].startswith(t)), "")
        return add(_TENS.get(tens, 0) + _ONES.get(m["native"].removeprefix(tens), 0), m["counted"])

    text = _FRACTION.sub(lambda m: add(_value(m[2]), f"{_value(m[1]):g}분의"), text)
    text = _KOREAN.sub(korean, text)
    text = _PLAIN.sub(lambda m: add(_value(m[1]), m[2]), text)
    return found, text


def amounts(text: str) -> set[tuple[float, str]]:
    """글에 든 (수, 단위). 모르는 단위는 ""."""
    return _read(text)[0]


def unreadable(text: str) -> bool:
    """수를 뜻하는 것 같은데 읽지 못한 말이 있는가."""
    rest = _read(text)[1]
    odd = any(unicodedata.numeric(c, None) is not None for c in rest)  # ⑭, Ⅲ, 三
    return odd or bool(_UNREADABLE.search(rest) or _KOREAN.search(rest))


def numbers_in(sentence: str, *sources: str) -> bool:
    """문장의 수가 모두 근거(조문 이름과 본문)에 있는가. 항·호 번호는 본문의 ①과 "1."도 센다."""
    if unreadable(sentence):
        return False
    known = set()
    for text in sources:
        known |= amounts(text)
        known |= {(unicodedata.numeric(mark), "항") for mark in re.findall(r"^[ \t]*([①-⑳㉑-㉟])", text, re.M)}
        known |= {(float(n), "호") for n in re.findall(r"^[ \t]*(\d+)\.", text, re.M)}
    values = {value for value, _ in known}
    return all((value, unit) in known if unit else value in values for value, unit in amounts(sentence))
