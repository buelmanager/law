"""LLM 전환(fallback) 테스트. 실행: python -m unittest backend.tests.test_llm"""

import unittest
from unittest.mock import patch

import requests

from backend.core.llm import GROQ_API_URL, MISTRAL_API_URL, LLMManager


def reply(status, content="ok"):
    res = requests.Response()
    res.status_code = status
    res.json = lambda: {"choices": [{"message": {"content": content}}]}
    return res


class FallbackTest(unittest.TestCase):
    def setUp(self):
        self.llm = LLMManager(mistral_api_key="m", groq_api_key="g")
        patch("backend.core.llm.time.sleep").start()
        self.addCleanup(patch.stopall)

    def run_with(self, *responses):
        with patch("backend.core.llm.requests.post", side_effect=list(responses)) as post:
            try:
                return self.llm.generate("hi", max_tokens=50), post
            except Exception as e:
                return e, post

    def test_groq_is_tried_first(self):
        text, post = self.run_with(reply(200, "hello"))
        self.assertEqual(text, "hello")
        self.assertEqual(post.call_args.args[0], GROQ_API_URL)
        self.assertGreater(post.call_args.kwargs["json"]["max_completion_tokens"], 50)

    def test_client_errors_move_to_next_without_retry(self):
        text, post = self.run_with(reply(429), reply(402), reply(200, "from mistral"))
        self.assertEqual(text, "from mistral")
        self.assertEqual(post.call_args.args[0], MISTRAL_API_URL)
        self.assertEqual(post.call_count, 3)

    def test_server_error_is_retried_once(self):
        text, post = self.run_with(reply(503), reply(200, "back"))
        self.assertEqual(text, "back")
        self.assertEqual(post.call_args.args[0], GROQ_API_URL)

    def test_empty_answer_moves_to_next(self):
        text, _ = self.run_with(reply(200, ""), reply(200, "real"))
        self.assertEqual(text, "real")

    def test_raises_when_everything_fails(self):
        error, _ = self.run_with(reply(402), reply(402), reply(402))
        self.assertIsInstance(error, requests.HTTPError)

    def test_mistral_only(self):
        with patch.dict("os.environ", {}, clear=True):
            self.llm = LLMManager(mistral_api_key="m")
        text, post = self.run_with(reply(200, "hi"))
        self.assertEqual(post.call_args.args[0], MISTRAL_API_URL)


if __name__ == "__main__":
    unittest.main()
