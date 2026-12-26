"""질문을 밖으로 보내기 전에 다듬고 개인정보를 가리기.

어떤 꼴을 가리고 어떤 꼴을 두는지는 backend/tests/fixtures/privacy_cases.json에 있고, 화면 쪽도 같은 자료를 쓴다.
이름, 주소, 차량 번호는 가리지 않는다.
"""

import re
import unicodedata

MASK = "(번호 가림)"

_BLANK_LETTERS = "\u115f\u1160\u3164\uffa0\u034f"  # 글자로 세지만 보이지 않는 것


def normalize(text: str) -> str:
    """NFC, 보이지 않는 글자 없음, 전각 글자와 다른 나라 숫자는 반각으로."""
    out = []
    for c in unicodedata.normalize("NFC", text):
        if 0xFF01 <= ord(c) <= 0xFF5E:
            c = chr(ord(c) - 0xFEE0)
        elif (digit := unicodedata.decimal(c, None)) is not None:
            c = str(digit)
        elif not c.isspace() and (unicodedata.category(c)[0] == "C" or c in _BLANK_LETTERS or "\ufe00" <= c <= "\ufe0f"):
            continue
        out.append(c)
    return "".join(out)


_LINES = "ㅡ\u1173ー一"  # 글자로 세지만 줄처럼 보이는 것
_DASH = rf"\s?[-‐-―−─━{_LINES}]\s?"
_S = rf"[\W_{_LINES}]{{1,3}}"  # 번호를 나누는 것: 공백과 기호 1~3글자
_MONTH_DAY = r"(?:0?[1-9]|1[0-2])", r"(?:0?[1-9]|[12]\d|3[01])"
_YEAR = r"(?:19|20)\d\d"
_ROUND = r"[1-9]\d*00"  # 딱 떨어지는 금액

# 번호처럼 보여도 두는 것. 같은 자리에서는 이것을 먼저 본다.
_KEEP = "|".join(
    [
        rf"(?:{_YEAR}|\d\d)[-./]\s?{_MONTH_DAY[0]}[-./]\s?{_MONTH_DAY[1]}(?!\d|\s?[-/.]\s?\d{{5}})",  # 날짜
        rf"{_YEAR}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)",  # 20260918
        rf"{_YEAR}(?:{_S}{_YEAR})+(?!\d)",  # 2023-2024-2025
        r"[1-9]\d{0,2}(?:,\d{3})+(?!\d|,\d)",  # 1,000,000
        rf"{_ROUND}(?:{_S}{_ROUND})*(?!\d|\s?-\s?\d)",  # 3500-4000
        r"\d+\s?원",
        r"\d{4}[가-힣]{1,3}\d+",  # 사건 번호
        rf"{_YEAR}-\d{{3,7}}(?!\d|{_DASH}\d|[\s.]\d{{4}})",  # 접수번호 2025-0012345
        r"(?:1350|1372|132)(?![-.]?\d)",  # 공식 상담전화
        r"\d{1,2}:\d\d",
    ]
)
_HANGUL_DIGIT = "공영일이삼사오육륙칠팔구"
_ANY_DIGIT = rf"[\d{_HANGUL_DIGIT}]"
_HIDDEN = r"[\dXx*●○•■#]"  # 스스로 가린 자리
_GROUP = rf"[\s\-‐-―−─━./_·~{_LINES}]{{1,3}}"  # 계좌를 나누는 것
_PRIVATE = "|".join(
    [
        rf"\d{{6}}(?:{_S})?[1-8]{_HIDDEN}{{6}}(?!\d)",  # 주민등록번호
        rf"\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]){_DASH}[1-8]{_HIDDEN}{{0,6}}(?!\d)",  # 900101-1
        rf"(?:(?:\+|00)?82(?:{_S})?0?\d{{1,2}}|0\d{{1,3}})(?:{_S})?\d{{3,4}}(?:{_S})?\d{{4}}(?!\d)",  # 전화
        rf"\d{{4}}(?:{_S}\d{{4}}){{2}}{_S}\d{{3,4}}(?!\d)",  # 카드
        rf"(?=(?:{_GROUP}|\d){{0,18}}\d{{5}})(?=\d(?:(?:{_GROUP})?\d){{9}})\d{{2,6}}(?:{_GROUP}\d{{2,9}}){{1,3}}(?!\d)",  # 계좌: 10자리 이상, 다섯 자리 이상인 묶음이 있음
        rf"\d{{3}}{_GROUP}\d{{4}}{_GROUP}\d{{4}}{_GROUP}\d\d(?!\d)",  # 302-1234-5678-91
        r"\d{10,}",
        rf"\d{{4}}{_DASH}\d{{4}}(?!\d)",  # 1234-5678
        rf"\d(?:{_GROUP}\d(?!\d)){{8,}}",  # 한 자리씩 띄어 씀
    ]
)
_NUMBER = re.compile(rf"(?<!\d)(?:(?P<keep>{_KEEP})|\+?(?:{_PRIVATE}))")
_LABELLED = re.compile(r"뒷자리\D{0,4}\d{4,7}")
# 한글이 섞인 번호: 공일공-1234-5678. 한글 숫자가 셋 이상 이어지고 모두 아홉 자리가 넘는 것만
_SPELLED = re.compile(
    rf"(?<![\d가-힣])(?=[\d\W_{_LINES}]{{0,12}}(?:[{_HANGUL_DIGIT}][\s-]?){{3}}){_ANY_DIGIT}(?:[\W_{_LINES}]{{0,3}}{_ANY_DIGIT}){{8,20}}"
)
_EMAIL = re.compile(
    r"(?:[A-Za-z0-9._%+-]{1,64}|(?<![가-힣])[가-힣]{1,10})\s{0,3}(?:@|\(at\)|골뱅이)\s{0,3}[A-Za-z0-9-]{2,63}(?:\s?\.\s?[A-Za-z0-9-]{2,63})*"
    r"|[A-Za-z0-9._%+-]{1,64}\s{0,3}@\s{0,3}[A-Za-z0-9-]{1,63}(?:\s?\.\s?[A-Za-z]{2,63})+"
)


def _mask(text: str) -> str:
    text = _EMAIL.sub(MASK, text)
    text = _SPELLED.sub(MASK, _LABELLED.sub(MASK, text))
    return _NUMBER.sub(lambda m: m[0] if m["keep"] else MASK, text)


def mask_private(text: str) -> str:
    return _mask(normalize(text))


def prepare(text: str, limit: int) -> str:
    """밖으로 보낼 한 줄. 근거의 [S1] 꼴을 흉내 내지 못하게 괄호를 뺀다."""
    text = re.sub(r"[\s\[\]<>【】〔〕]+", " ", normalize(text)).strip()
    if len(text) > limit:  # 잘린 끝에 번호의 앞부분이 남지 않게 한다
        text = re.sub(rf"[\s\d\W_{_HANGUL_DIGIT}]+$", "", text[:limit])
    return _mask(text)
