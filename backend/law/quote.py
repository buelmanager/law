"""AI가 쓴 글을 조문의 글자와 대조하기. 인용 규칙은 화면(site/src/lib/quote.ts)과 같다."""

import re
import unicodedata

MIN_QUOTE = 10

# 한 덩어리로 읽는 수: 14, 1,000만, 2천만, 1억 5천만, 천만. "다만", "만 19세"의 만은 앞에 수가 없어 들지 않는다.
NUMBER = re.compile(r"[0-9]+(?:[.,][0-9]+)*(?:[십백천만억]+(?: ?[0-9]+(?:[.,][0-9]+)*)?)*|[십백천만억]{2,}")


def _same_dots(text: str) -> str:
    return unicodedata.normalize("NFC", text).replace("ㆍ", "·")


def find_quote(text: str, quote: str) -> tuple[int, int] | None:
    """인용이 NFC인 본문에 있는 자리 [처음, 끝). 공백만 무시한다.

    공백을 뺀 10자보다 짧거나, 처음이나 끝이 수의 한가운데면("14일"을 "4일"로) 없는 것으로 본다.
    """
    letters = re.sub(r"\s+", "", _same_dots(quote))
    if len(letters) < MIN_QUOTE:
        return None
    text = _same_dots(text)
    numbers = [m.span() for m in NUMBER.finditer(text)]
    spaced = r"\s*".join(map(re.escape, letters))
    for m in re.finditer(f"(?=({spaced}))", text):
        if not any(start < at < end for start, end in numbers for at in m.span(1)):
            return m.span(1)
    return None


def quote_matches(quote: str, text: str) -> bool:
    return find_quote(unicodedata.normalize("NFC", text), quote) is not None


def paragraphs(text: str) -> list[str]:
    """①②③ 항마다. 이어 붙이면 본문과 같다. 항이 없는 조문·별표·판례는 통째로 하나다."""
    return [p for p in re.split(r"^(?=[ \t]*[①-⑳㉑-㉟])", text, flags=re.M) if p.strip()]


def quoted_paragraphs(text: str, quote: str) -> list[str]:
    """인용이 걸친 항."""
    start, end = find_quote(text, quote) or (0, 0)
    out, at = [], 0
    for p in paragraphs(text):
        if at < end and start < at + len(p):
            out.append(p)
        at += len(p)
    return out


PROVISO = re.compile(r"(?<![가-힣])(?:다만|그러나)[,\s](?:[^\n]*?다\.(?=\s|$)|[^\n]*)")


def provisos(paragraph: str) -> list[str]:
    """항에 든 예외 문장. "다음 각 호"를 가리키면 그 목록까지 담는다."""
    out = []
    for m in PROVISO.finditer(paragraph):
        rest = paragraph[m.end() :].partition("\n")[2].rstrip()
        lists_items = re.search(r"다음 각 ?[호목]", m[0]) and rest
        out.append(m[0].strip() + (f"\n{rest}" if lists_items else ""))
    return out
