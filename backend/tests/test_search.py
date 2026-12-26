"""검색(backend/law/search.py) 테스트. 실행: .venv/bin/pytest backend/tests/test_search.py -q

모델 시험: HF_HOME=<모델 폴더> HF_HUB_OFFLINE=1 .venv/bin/pytest -q -m model
"""

import re
import shutil
from dataclasses import replace

import numpy as np
import pytest

from backend.law import search
from backend.law.corpus import CORPUS, load_articles, load_expansions
from backend.law.search import (
    LawSearch,
    StaleVectors,
    corpus_hash,
    load_embedder,
    load_vectors,
    merge,
    owners,
    stored_corpus_hash,
)
from tools.corpus import build_vectors
from tools.corpus.build_vectors import units

FAR = "민법 제660조"


def nothing(_):
    return np.zeros(768, "float32")


@pytest.fixture(scope="module")
def articles():
    return load_articles()


@pytest.fixture(scope="module")
def expansions():
    return load_expansions()


@pytest.fixture(scope="module")
def vectors():
    return load_vectors()


@pytest.fixture(scope="module")
def words():
    return LawSearch(None)


@pytest.fixture(scope="module")
def merged(vectors):
    """무엇을 묻든 FAR 조문의 벡터를 내는 가짜 임베딩."""
    ids, v = vectors
    return LawSearch(lambda _: v[ids.index(FAR)])


def test_word_only_mode(words):
    assert words.articles("야근했는데 수당을 안 줘요")[0].article.id == "근로기준법 제56조"


def test_word_only_cosine_is_zero(words):
    assert {h.cosine for h in words.articles("보증금")} == {0.0}


def test_k_and_unique(words):
    h = words.articles("보증금", 5)
    assert len(h) == len({x.article.id for x in h}) == 5


@pytest.mark.parametrize("query", ["", "??? ㅠㅠ"])
def test_empty_or_symbols(words, merged, query):
    assert words.articles(query) == merged.articles(query) == words.cases(query) == []


def test_annex_is_searched_like_an_article(words):
    ids = [h.article.id for h in words.articles("5인 미만 사업장에 적용되는 규정")]
    assert "근로기준법 시행령 별표 1" in ids


def test_cases(words):
    assert "해석례 24-0211" in [c.id for c in words.cases("근로계약 기간 말일이 지나면 계약이 만료되나요")]
    assert len(words.cases("보증금", 1)) == 1
    assert words.cases("뷁뷁뷁") == []


def order(words, meaning):
    return [i for i, _ in merge(words, meaning)]


def test_merge_keeps_the_top_two_of_each_ranking():
    # 7·8은 두 순위에 모두 있어 점수가 가장 높지만, 각 순위의 1~2위(1·2, 3·4)가 먼저다.
    assert order([1, 2, 7, 8], [3, 4, 7, 8]) == [1, 3, 2, 4, 7, 8]


def test_merge_order_is_fixed():
    # 보장 자리도 나머지도 RRF 점수 순, 동점이면 번호가 작은 쪽. 어느 순위에서 왔는지는 상관없다.
    assert order([9, 2], [1, 5]) == order([1, 5], [9, 2]) == [1, 9, 2, 5]
    assert order([9, 2], [2, 5]) == [2, 9, 5]
    assert merge([9, 2], [2, 5])[0] == (2, 1 / 62 + 1 / 61)


def test_merge_has_no_duplicates():
    assert order([1, 2, 3], [1, 2, 3]) == [1, 2, 3]
    assert order([1, 2, 3], [2, 1, 4]) == [1, 2, 3, 4]


def test_merge_of_short_or_long_rankings():
    assert order([], [4, 3, 5]) == [4, 3, 5]  # 겹치는 낱말이 없는 질문
    assert len(merge(list(range(80)), [])) == 50


def test_words_and_meaning_are_merged(merged):
    # 질문의 낱말은 제56조를, 가짜 임베딩은 엉뚱한 조문을 가리킨다. 한쪽에서만 1위여도 앞에 나온다.
    hits = merged.articles("야근했는데 수당을 안 줘요")
    ids = [h.article.id for h in hits]
    assert len(set(ids)) == 5
    assert {"근로기준법 제56조", FAR} <= set(ids[:4])
    assert hits[ids.index(FAR)].cosine == pytest.approx(1, abs=0.01)


def test_small_k_is_a_prefix(words, merged):
    for s in (words, merged):
        five = s.articles("야근했는데 수당을 안 줘요", 5)
        assert all(s.articles("야근했는데 수당을 안 줘요", k) == five[:k] for k in (1, 2, 3))


def test_word_only_order_is_by_score(words):
    scores = [h.score for h in words.articles("야근했는데 수당을 안 줘요", 10)]
    assert scores == sorted(scores, reverse=True)


def test_vectors_match_corpus():
    assert set(owners()) <= {a.id for a in load_articles()} and stored_corpus_hash() == corpus_hash()


def test_every_article_and_expansion_has_a_vector(vectors, articles, expansions):
    ids = vectors[0]
    assert set(ids) == {a.id for a in articles}
    assert len(ids) >= len(articles) + sum(map(len, expansions.values()))


def test_vectors_are_normalized(vectors):
    assert np.linalg.norm(vectors[1], axis=1) == pytest.approx(1, abs=0.01)


def test_vectors_under_limit():
    for name in search.VECTOR_FILES:
        assert (CORPUS / name).stat().st_size < 10_000_000


BOTH = "vectors.npz, vectors_expansions.npz"


@pytest.mark.parametrize(
    "change, stale",
    [
        (lambda a, e: ([replace(a[0], text=a[0].text + " 고침"), *a[1:]], e), "vectors.npz"),
        (lambda a, e: ([replace(a[0], title=a[0].title + " 고침"), *a[1:]], e), "vectors.npz"),
        (lambda a, e: ([a[1], a[0], *a[2:]], e), BOTH),
        (lambda a, e: (a, {**e, FAR: ["새 표현"]}), "vectors_expansions.npz"),
    ],
    ids=["본문", "제목", "순서", "표현"],
)
def test_stale_vectors_stop_the_start(monkeypatch, articles, expansions, change, stale):
    new_articles, new_expansions = change(articles, expansions)
    monkeypatch.setattr(search, "load_articles", lambda: new_articles)
    monkeypatch.setattr(search, "load_expansions", lambda: new_expansions)
    with pytest.raises(StaleVectors, match=f"^{stale}: .*build_vectors"):
        LawSearch(nothing)


@pytest.mark.parametrize("name, value", [("AMENDMENT", re.compile("다른 규칙")), ("RULES_VERSION", 0)])
def test_changed_rules_make_vectors_stale(monkeypatch, name, value):
    monkeypatch.setattr(search, name, value)
    assert search.stale_vectors() == list(search.VECTOR_FILES)


def test_missing_vectors_stop_only_the_merged_search(monkeypatch, tmp_path):
    monkeypatch.setattr(search, "CORPUS", tmp_path)
    with pytest.raises(StaleVectors, match=f"^{BOTH}: .*build_vectors"):
        LawSearch(nothing)
    assert LawSearch(None).articles("보증금")


def lfs_pointer(p):
    p.write_text("version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 4302263\n")


@pytest.mark.parametrize(
    "spoil",
    [
        lambda p: p.unlink(),
        lfs_pointer,
        lambda p: p.write_bytes(p.read_bytes()[:1000]),
        lambda p: p.write_bytes(b""),
        lambda p: np.savez(p, vectors=np.zeros((1, 768))),
    ],
    ids=["없음", "LFS 포인터", "잘린 파일", "빈 파일", "해시 없음"],
)
def test_one_broken_file_is_stale(monkeypatch, tmp_path, spoil):
    for name in search.VECTOR_FILES:
        shutil.copy(CORPUS / name, tmp_path)
    spoil(tmp_path / "vectors_expansions.npz")
    monkeypatch.setattr(search, "CORPUS", tmp_path)
    with pytest.raises(StaleVectors, match="^vectors_expansions.npz: "):
        LawSearch(nothing)


def test_interrupted_save_keeps_the_old_file(monkeypatch, tmp_path):
    path = tmp_path / "vectors.npz"
    build_vectors.save(path, a=np.array([1]))

    def stop_midway(f, **_):
        f.write(b"half")
        raise KeyboardInterrupt

    monkeypatch.setattr(np, "savez_compressed", stop_midway)
    with pytest.raises(KeyboardInterrupt):
        build_vectors.save(path, a=np.array([2]))
    assert np.load(path)["a"].tolist() == [1]


def test_units_split_long_articles(articles):
    a = replace(articles[0], law="가법", article="제1조", title="나")
    head = "가법 제1조 나\n"
    fits = lambda s: len(s) <= len(head) + 12
    assert units(replace(a, text="짧다<개정 2020.1.1>"), fits) == [head + "짧다"]
    assert units(replace(a, text="① 가나다라마\n② 가나\n  1. 다\n  2. 라마바"), fits) == [
        head + "① 가나다라마",
        head + "② 가나\n  1. 다",
        head + "  2. 라마바",
    ]


@pytest.fixture(scope="module")
def full():
    return LawSearch(load_embedder())


@pytest.mark.model
def test_everyday(full):
    assert "근로기준법 제26조" in [h.article.id for h in full.articles("내일부터 나오지 말래요")]


@pytest.mark.model
def test_embedder_is_normalized():
    v = load_embedder()("월급을 못 받았어요")
    assert v.shape == (768,) and v.dtype == np.float32 and np.linalg.norm(v) == pytest.approx(1, abs=1e-3)
