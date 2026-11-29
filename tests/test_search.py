import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from unittest.mock import patch

from codemap import search, storage
from codemap.repository import SourceFile
from codemap.semantic import EmbeddingModel


REPOSITORY = "example/search"
SHA = "1" * 40
TARGET_PATH = "tools/report #1.py"
TARGET_SOURCE = "# " + "x" * 190 + "\n\ndef parse_count(value):\n    return int(value)\n"
QUERY = "Где отсекаются просроченные записи?"


class SearchTest(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(TemporaryDirectory())) / "search.sqlite3"
        self.files = [SourceFile(f"data/item{index}.py", f"value = {index}\n") for index in range(20)]
        self.files.append(SourceFile(TARGET_PATH, TARGET_SOURCE))
        storage.initialize(self.database)
        storage.save_snapshot(self.database, REPOSITORY, SHA, self.files)
        self.enterContext(patch.dict(os.environ, {
            "CODEMAP_EMBEDDING_MODEL": "test-model",
            "CODEMAP_OLLAMA_URL": "http://127.0.0.1:11434",
        }))
        self.digest = "local-model-digest"
        self.inputs = []

    def model_reply(self, path, deadline, payload=None):
        if path == "/api/tags":
            return {"models": [{"name": "test-model:latest", "digest": self.digest}]}
        self.assertEqual(path, "/api/embed")
        self.assertEqual(payload["model"], "test-model")
        texts = payload["input"]
        self.inputs.append(texts)
        return {"embeddings": [
            [1.5, 0.0] if text == QUERY or text.startswith(TARGET_PATH + "\n") else [0.8, 1.0]
            for text in texts
        ]}

    def test_text_returns_exact_source_without_an_embedding_model(self):
        with patch.dict(os.environ, {"CODEMAP_EMBEDDING_MODEL": ""}), patch(
            "codemap.semantic.EmbeddingModel.request_json",
        ) as request:
            hit, = search.find(self.database, REPOSITORY, SHA, "parse_count")
            self.assertEqual((hit.path, hit.start_line, hit.end_line), (TARGET_PATH, 1, 4))
            self.assertEqual(hit.text, TARGET_SOURCE.removesuffix("\n"))
            with self.assertRaises(search.EmbeddingUnavailable):
                search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            request.assert_not_called()

    def test_semantic_batches_every_chunk_and_reuses_the_corpus(self):
        self.assertEqual(search.find(self.database, REPOSITORY, SHA, QUERY), [])
        with patch("codemap.semantic.EmbeddingModel.request_json", side_effect=self.model_reply):
            first_results = search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            warm_results = search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")

        self.assertEqual(first_results, warm_results)
        self.assertEqual(len(first_results), 8)
        first_hit = first_results[0]
        self.assertEqual((first_hit.path, first_hit.start_line, first_hit.end_line), (TARGET_PATH, 1, 4))
        self.assertEqual(first_hit.text, TARGET_SOURCE.removesuffix("\n"))
        self.assertEqual([len(batch) for batch in self.inputs], [1, 16, 5, 1])
        self.assertEqual({text.partition("\n")[0] for batch in self.inputs[1:3] for text in batch},
                         {file.path for file in self.files})
        self.assertIn("def parse_count(value):", self.inputs[2][-1])

    def test_digest_and_sha_changes_rebuild_embeddings(self):
        with patch("codemap.semantic.EmbeddingModel.request_json", side_effect=self.model_reply):
            search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            self.digest = "different-digest"
            search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            new_sha = "2" * 40
            revised = SourceFile(TARGET_PATH, "revised = True\n")
            storage.save_snapshot(self.database, REPOSITORY, new_sha, [revised])
            with self.assertRaises(storage.StaleSnapshot):
                search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            hit, = search.find(self.database, REPOSITORY, new_sha, QUERY, mode="semantic")

        self.assertEqual([len(batch) for batch in self.inputs], [1, 16, 5, 1, 16, 5, 1, 1])
        self.assertEqual(hit.text, "revised = True")
        self.assertIn(hit.text, self.inputs[-1][0])

    def test_cloud_model_is_rejected_before_sending_any_source(self):
        with patch("codemap.semantic.EmbeddingModel.request_json") as request:
            request.return_value = {"models": [{
                "name": "test-model:latest", "digest": self.digest, "remote_host": "example.invalid",
            }]}
            with self.assertRaises(search.EmbeddingUnavailable):
                search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            request.assert_called_once()
            self.assertEqual(request.call_args.args[0], "/api/tags")

    def test_invalid_embeddings_fail_without_changing_text_results(self):
        def malformed_reply(path, deadline, payload=None):
            if path == "/api/embed":
                return {"embeddings": [[float("nan"), 0.0]]}
            return self.model_reply(path, deadline, payload)

        with patch("codemap.semantic.EmbeddingModel.request_json", side_effect=malformed_reply):
            with self.assertRaises(search.EmbeddingUnavailable):
                search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
        hit, = search.find(self.database, REPOSITORY, SHA, "parse_count")
        self.assertEqual(hit.path, TARGET_PATH)

    def test_transport_posts_utf8_directly_to_local_ollama(self):
        model = EmbeddingModel.configured()
        with patch("codemap.semantic.http.client.HTTPConnection") as connect:
            connection = connect.return_value
            response = connection.getresponse.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = b'{"embeddings": [[1.0, 0.0]]}'
            vector, = model.embed([QUERY], monotonic() + 2)

        self.assertEqual(list(vector), [1.0, 0.0])
        self.assertEqual(connect.call_args.args, ("127.0.0.1",))
        self.assertEqual(connect.call_args.kwargs["port"], 11434)
        self.assertGreater(connect.call_args.kwargs["timeout"], 0)
        method, path, raw, headers = connection.request.call_args.args
        self.assertEqual((method, path), ("POST", "/api/embed"))
        self.assertEqual(json.loads(raw), {"model": "test-model", "input": [QUERY]})
        self.assertEqual(headers, {"Content-Type": "application/json"})

    def test_model_endpoint_must_be_loopback(self):
        with patch.dict(os.environ, {"CODEMAP_OLLAMA_URL": "https://example.invalid"}), patch(
            "codemap.semantic.http.client.HTTPSConnection",
        ) as connect:
            with self.assertRaises(search.EmbeddingUnavailable):
                search.find(self.database, REPOSITORY, SHA, QUERY, mode="semantic")
            connect.assert_not_called()
