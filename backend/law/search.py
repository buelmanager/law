"""질문에 맞는 조문과 판례 찾기.

조문은 두 순위를 합친다: 낱말(BM25)과 의미(임베딩). 둘 다 조문 본문에 일상어 표현(expansions.json)을 더해서 본다.
판례는 낱말로만 찾는다. 벡터는 tools/corpus/build_vectors.py 가 만든다.
"""

import hashlib
import json
import math
import re
import zipfile
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from backend.law.corpus import CORPUS, Article, Case, load_articles, load_cases, load_expansions

MODEL = "intfloat/multilingual-e5-base"
REVISION = "d128750597153bb5987e10b1c3493a34e5a4502a"
MAX_TOKENS = 512
THREADS = 2  # 무료 서버의 CPU 수

# 본문과 표현을 한 파일에 담으면 10MB를 넘는다.
BODY, EXPANSIONS = VECTOR_FILES = ("vectors.npz", "vectors_expansions.npz")

TITLE_WEIGHT = 3
RRF_K = 60
RRF_DEPTH = 50  # 순위마다 앞에서 이만큼만 합친다
KEEP_TOP = 2  # 순위마다 이만큼은 합친 결과의 맨 앞에 둔다

# 개정 표시. 검색어가 아니므로 색인과 벡터에서 뺀다.
AMENDMENT = re.compile(r"<[^<>]*\d{4}\.[^<>]*>|\[(?:본조|전문|제목|종전)[^\]]*\]")

# 벡터로 만들 글을 짓는 규칙(tools/corpus/build_vectors.py)의 판 번호. 규칙을 바꾸면 하나 올린다.
RULES_VERSION = 1


class StaleVectors(RuntimeError):
    """벡터가 없거나 지금 자료로 만든 것이 아니다. LawSearch(None)은 그래도 쓸 수 있다."""


@dataclass(frozen=True)
class Hit:
    article: Article
    score: float  # 낱말 전용이면 BM25, 아니면 RRF 점수. 각 순위의 1~2위를 앞에 두므로 결과가 점수 순은 아닐 수 있다.
    cosine: float  # 질문과 가장 가까운 벡터의 코사인. 낱말 전용이면 0.0


def grams(text: str) -> list[str]:
    """한글은 두 글자씩, 영문·숫자는 낱말째."""
    out = []
    for w in re.findall(r"[가-힣]+|[a-z0-9]+", text.lower()):
        out += [w] if len(w) == 1 or w.isascii() else [w[i : i + 2] for i in range(len(w) - 1)]
    return out


def bag(title: str, *texts: str) -> Counter:
    c = Counter(g for t in texts for g in grams(t))
    for g in grams(title):
        c[g] += TITLE_WEIGHT
    return c


class BM25:
    def __init__(self, docs: list[Counter], k1: float = 1.2, b: float = 0.75):
        lengths = [sum(d.values()) for d in docs]
        mean = sum(lengths) / len(docs)
        postings = defaultdict(list)
        for i, d in enumerate(docs):
            for g, f in d.items():
                postings[g].append((i, f * (k1 + 1) / (f + k1 * (1 - b + b * lengths[i] / mean))))
        self.weights = {}
        for g, p in postings.items():
            idf = math.log(1 + (len(docs) - len(p) + 0.5) / (len(p) + 0.5))
            self.weights[g] = [(i, idf * w) for i, w in p]

    def top(self, query: str, k: int) -> list[tuple[int, float]]:
        """(문서 번호, 점수). 겹치는 낱말이 없는 문서는 나오지 않는다."""
        scores = defaultdict(float)
        for g, n in Counter(grams(query)).items():
            for i, w in self.weights.get(g, ()):
                scores[i] += n * w
        return sorted(scores.items(), key=lambda x: (-x[1], x[0]))[:k]


def merge(words: list[int], meaning: list[int]) -> list[tuple[int, float]]:
    """두 순위를 RRF로 합치되, 각 순위의 1~2위를 맨 앞에 둔다. 한쪽에서만 앞선 조문이 밀리지 않게 하려는 것이다."""
    scores = defaultdict(float)
    for ranking in (words, meaning):
        for r, i in enumerate(ranking[:RRF_DEPTH], 1):
            scores[i] += 1 / (RRF_K + r)
    first = {*words[:KEEP_TOP], *meaning[:KEEP_TOP]}
    return sorted(scores.items(), key=lambda x: (x[0] not in first, -x[1], x[0]))


def corpus_hash() -> dict[str, str]:
    """벡터 파일마다, 그 벡터를 만드는 데 쓰는 자료·모델·규칙의 해시."""
    rules = [MODEL, REVISION, MAX_TOKENS, AMENDMENT.pattern, RULES_VERSION]
    articles, expansions = load_articles(), load_expansions()
    sources = {
        BODY: [(a.id, a.law, a.article, a.title, a.text) for a in articles],
        EXPANSIONS: [(a.id, expansions.get(a.id, [])) for a in articles],
    }
    return {
        name: hashlib.sha256(json.dumps([rules, rows]).encode()).hexdigest()
        for name, rows in sources.items()
    }


def stored_corpus_hash() -> dict[str, str]:
    """벡터 파일마다, 만들 때 적어 둔 해시. 파일이 없거나 깨졌으면(LFS 포인터 글 포함) 빠진다."""
    out = {}
    for name in VECTOR_FILES:
        try:
            with np.load(CORPUS / name) as z:
                out[name] = str(z["corpus_hash"])
        except (FileNotFoundError, ValueError, EOFError, KeyError, zipfile.BadZipFile):
            pass
    return out


def stale_vectors() -> list[str]:
    """다시 만들어야 하는 벡터 파일."""
    now, stored = corpus_hash(), stored_corpus_hash()
    return [name for name in VECTOR_FILES if stored.get(name) != now[name]]


def load_vectors() -> tuple[list[str], np.ndarray]:
    """(벡터마다 그 조문 id, 벡터). 조문 하나에 벡터가 여럿이다."""
    ids, vectors = [], []
    for name in VECTOR_FILES:
        with np.load(CORPUS / name) as z:
            ids += z["owners"].tolist()
            vectors.append(z["vectors"].astype("float32"))
    return ids, np.concatenate(vectors)


def owners() -> list[str]:
    return load_vectors()[0]


def load_model():
    import torch
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(THREADS)
    model = SentenceTransformer(MODEL, revision=REVISION, device="cpu")
    model.max_seq_length = MAX_TOKENS
    return model


def load_embedder() -> Callable[[str], np.ndarray]:
    """질문 → 길이 1인 벡터."""
    model = load_model()
    return lambda query: model.encode("query: " + query, normalize_embeddings=True, show_progress_bar=False)


class LawSearch:
    def __init__(self, embed: Callable[[str], np.ndarray] | None):
        """embed가 None이면 낱말로만 찾는다. 아니면 벡터가 자료와 맞아야 하고, 맞지 않으면 StaleVectors."""
        if embed and (stale := stale_vectors()):
            raise StaleVectors(
                f"{', '.join(stale)}: 지금 자료로 만든 벡터가 아닙니다. python -m tools.corpus.build_vectors 를 다시 돌리세요."
            )
        self._articles, self._cases = load_articles(), load_cases()
        expansions = load_expansions()
        self._article_words = BM25(
            [bag(a.title, AMENDMENT.sub("", a.text), a.law, *expansions.get(a.id, [])) for a in self._articles]
        )
        self._case_words = BM25([bag(c.title, c.gist) for c in self._cases])
        self._embed = embed
        if embed:
            ids, self._vectors = load_vectors()
            index = {a.id: i for i, a in enumerate(self._articles)}
            self._owner = np.array([index[i] for i in ids])

    def articles(self, query: str, k: int = 5) -> list[Hit]:
        if not grams(query):
            return []
        words = self._article_words.top(query, RRF_DEPTH if self._embed else k)
        if not self._embed:
            return [Hit(self._articles[i], score, 0.0) for i, score in words]
        cosine = np.full(len(self._articles), -1.0, "float32")
        np.maximum.at(cosine, self._owner, self._vectors @ self._embed(query))
        meaning = np.argsort(-cosine, kind="stable")[:RRF_DEPTH].tolist()
        merged = merge([i for i, _ in words], meaning)[:k]
        return [Hit(self._articles[i], score, float(cosine[i])) for i, score in merged]

    def cases(self, query: str, k: int = 2) -> list[Case]:
        return [self._cases[i] for i, _ in self._case_words.top(query, k)]
