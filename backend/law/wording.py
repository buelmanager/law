"""AI가 쓴 문장 하나를 내보내도 되는지 말만 보고 가리기. 뜻이 맞는지는 확인 호출이 본다."""

import re

from backend.law.privacy import normalize
from backend.law.search import grams

MAX_SENTENCE = 160

PERSONAL = re.compile(r"당신|귀하|질문자|질문하신|(?:고객|선생|이용자|사용자|회원|의뢰인)님|그쪽")
# 결과를 정해 버리는 말
VERDICT = re.compile(
    r"이(?:깁|겨|길|긴다|기[는고며실])|승소|패소|무효(?:입|예|가 [되됩돼])|구속(?!력)|처벌(?:됩|돼|될|받)|[유무]죄|(?:위법|불법)(?:입|이에)|잘못(?:했|입)"
)
ENTITLED = re.compile(r"받(?:을|으실|아낼) 수 (?:있|없)|받게 (?:되|됩|돼)|받(?:습니다|아요|으십니다)|권리가 (?:있|없)")
# "이 경우"는 조건을 풀어 쓴 것이 아니다
VAGUE_CONDITION = re.compile(r"(?:이|그|이런|그런|이러한|그러한) ?(?:경우|때)|경우(?=입|이에)")
CONDITION = re.compile(r"(?:다|라|으|하|되|가|오|주|나|지|치|시|리)면(?![가-힣])|[가-힣] (?:경우|때)")
LINK = re.compile(r"://|www\.|[A-Za-z0-9]\.[A-Za-z]{2,}")
# 자료에 없다, 여기서 알 수 없다: 건넨 근거에 없을 뿐인데 법에 없는 것처럼 들린다.
# "근거 없이", "자료에 따르면 … 없습니다", "자료에 서명이 없으면"은 아니다
ABSENT = re.compile(
    r"(?:자료|근거)(?:에는|에서는|에서|에(?! ?(?:따|의하|의해|비추))|만으로는|만으로|로는)(?:(?!면 |때 |경우 )[^,.]){0,30}?"
    r"(?:없(?!으면|을|는(?! ?(?:내용|규정|것))|더라도|이 )|(?:나와|적혀|들어) 있지 않(?!으면|을|은))"
    r"|(?:여기서|여기서는|이것만으로는?) (?:[가-힣]+ ){0,3}?(?:알|확인할|답할|판단할) 수(?:는|가)? 없"
)
# 문장이 끝난 뒤에 글이 더 있다
MORE = re.compile(r"[.!?。…;](?!\d)\s*\S|(?:니다|니까|세요|[어아해돼예에]요|시오)\s+\S")

COMMON_WORDS = {"경우", "있는", "없는", "따라", "대하", "대한", "하여", "하는", "그런", "이런", "모든", "다른", "하지", "않는", "않은", "관한", "위하", "또는"}


def clean(text: str) -> str:
    """꾸밈 기호와 보이지 않는 글자를 뺀 한 줄."""
    text = re.sub(r"\s+", " ", normalize(text)).strip()
    return re.sub(r"^(?:[-•]|\d+[.)])\s+|[<>*`#_|\[\]]|~~", "", text).strip()


def objection(text: str) -> str:
    """내보낼 수 없는 까닭. 짧은 한 문장이고, 사람을 가리키거나 결과를 단정하지 않으면 ""."""
    if not text or len(text) > MAX_SENTENCE:
        return f"비었거나 {MAX_SENTENCE}자를 넘는다"
    if MORE.search(text.rstrip(" .!?。…\"'”’")):
        return "한 문장이 아니다"
    if PERSONAL.search(text):
        return "읽는 사람을 직접 가리킨다"
    if VERDICT.search(text):
        return "결과를 단정한다"
    if LINK.search(text):
        return "링크나 영문 주소가 있다"
    if ABSENT.search(text):
        return "자료에 없다거나 여기서 알 수 없다고 말한다"
    if ENTITLED.search(text) and not CONDITION.search(VAGUE_CONDITION.sub("", text)):
        return "조건을 풀어 쓰지 않고 받을 수 있다거나 없다고 말한다"
    return ""


def acceptable(text: str) -> bool:
    return not objection(text)


def shares_words(text: str, law: str) -> bool:
    """문장의 낱말(앞 두 글자)이 근거에 하나라도 있는가. 없으면 상관없는 근거를 붙인 것이다."""
    words = {w[:2] for w in re.findall(r"[가-힣]{2,}", text)} - COMMON_WORDS
    return bool(words & set(grams(law)))
