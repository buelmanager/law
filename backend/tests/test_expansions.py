"""조문별 일상어 표현(corpus/expansions.json) 테스트. 실행: .venv/bin/pytest backend/tests/test_expansions.py -q"""

import re
from collections import Counter

from backend.law.corpus import load_articles, load_expansions


def test_keys_are_current_articles():
    ids = {a.id for a in load_articles()}
    assert [k for k in load_expansions() if k not in ids] == []


def test_count_and_length():
    ex = load_expansions()
    assert {k: len(v) for k, v in ex.items() if not 4 <= len(v) <= 8} == {}
    assert [s for v in ex.values() for s in v if not s.strip() or s != s.strip() or len(s) > 40] == []


def test_no_duplicates():
    # 띄어쓰기나 물음표만 다른 문장도 같은 문장으로 본다.
    n = Counter(re.sub(r"[\s?.,!~]", "", s) for v in load_expansions().values() for s in v)
    assert [s for s, c in n.items() if c > 1] == []


def test_coverage():
    ex = load_expansions()
    assert len(ex) >= 700
    for i in [
        "민법 제660조",
        "특정범죄 가중처벌 등에 관한 법률 제5조의13",
        "자동차관리법 제58조",
        "근로기준법 제31조",
        "남녀고용평등과 일ㆍ가정 양립 지원에 관한 법률 제3조",
    ]:
        assert i in ex


def test_small_business_annex():
    # 별표 원문에는 "상시 4명 이하"만 있어서 사람들이 쓰는 말을 붙여 준다.
    joined = " ".join(load_expansions()["근로기준법 시행령 별표 1"])
    assert "5인 미만" in joined and "4명" in joined
