import os
import unittest
from array import array
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from codemap import chunking, search, storage
from codemap.repository import SourceFile
from codemap.semantic import EmbeddingModel


REPOSITORY = "fixture/retrieval"
SHA = "3" * 40
SECOND_SHA = "4" * 40


class ChunkingTest(unittest.TestCase):
    def test_decorators_methods_and_comments_keep_physical_ranges(self):
        lines = [
            "# Module overview", "", "@(  # The decorator starts here", "    decorate", ")",
            "async def fetch():", "    return 42", "", "class Handler:", "    \"\"\"Handler docs.\"\"\"",
            "    def dispatch(self):", *[f"        value = {index}" for index in range(36)],
            "        return value", "", "    @staticmethod", "    def finish():", "        return 'done'",
        ]
        source = "\r\n".join(lines) + "\r\n"
        chunks = list(chunking.source_chunks("service.py", source))
        self.assertEqual([(start, end) for start, end, _ in chunks], [
            (1, 2), (3, 7), (9, 10), (11, 46), (35, 48), (50, 52),
        ])
        for start, end, text in chunks:
            self.assertEqual(text, "\n".join(lines[start - 1:end]))

    def test_malformed_code_and_documentation_use_overlapping_windows(self):
        lines = ["def malformed(", *[f"# line {index}" for index in range(45)]]
        source = "\n".join(lines)
        for path in ("broken.py", "README.md"):
            self.assertEqual(list(chunking.source_chunks(path, source)), [
                (1, 36, "\n".join(lines[:36])), (25, 46, "\n".join(lines[24:])),
            ])


class RetrievalTest(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(TemporaryDirectory())) / "retrieval.sqlite3"
        storage.initialize(self.database)

    def save(self, **sources):
        storage.save_snapshot(self.database, REPOSITORY, SHA, [SourceFile(path, text) for path, text in sources.items()])

    def retrieve(self, query="needle", **options):
        return search.retrieve(self.database, REPOSITORY, SHA, query, **options)

    def test_semantic_default_and_unavailable_only_fallback(self):
        self.save(**{"target.py": "needle = True\n"})
        chunks = storage.all_search_chunks(self.database, REPOSITORY, SHA)
        with patch("codemap.search.semantic_search", return_value=chunks) as semantic:
            self.assertEqual(self.retrieve(), search.Retrieval(chunks, "semantic"))
            semantic.assert_called_once_with(self.database, REPOSITORY, SHA, "needle")
        with patch("codemap.search.semantic_search", return_value=[]):
            self.assertEqual(self.retrieve(), search.Retrieval([], "semantic"))
        with patch("codemap.search.semantic_search", side_effect=search.EmbeddingUnavailable):
            self.assertEqual(self.retrieve(), search.Retrieval(chunks, "text", fallback=True))
            self.assertEqual(self.retrieve("xyznomatch"), search.Retrieval([], "text", fallback=True))
            with self.assertRaises(search.EmbeddingUnavailable):
                self.retrieve(fallback=False)
        with patch("codemap.search.semantic_search", side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.retrieve()

    def test_hybrid_prioritizes_a_chunk_ranked_by_both_retrievers(self):
        self.save(**{"text.py": "needle = True\n", "shared.py": "needle = True\n", "semantic.py": "value = True\n"})
        lexical, shared, semantic = storage.all_search_chunks(self.database, REPOSITORY, SHA)
        with patch("codemap.search.semantic_search", return_value=[semantic, shared]):
            self.assertEqual(self.retrieve(mode="hybrid"), search.Retrieval([shared, lexical, semantic], "hybrid"))

    def test_semantic_discards_nonpositive_matches(self):
        self.save(**{"orthogonal.py": "other = True\n", "opposite.py": "unrelated = True\n"})
        vectors = [[array("f", [1, 0])], [array("f", [0, 1]), array("f", [-1, 0])]]
        with (
            patch.dict(os.environ, {
                "CODEMAP_EMBEDDING_MODEL": "test-model",
                "CODEMAP_OLLAMA_URL": "http://127.0.0.1:11434",
            }),
            patch.object(EmbeddingModel, "digest", return_value="test-digest"),
            patch.object(EmbeddingModel, "embed", side_effect=vectors),
        ):
            self.assertEqual(self.retrieve(), search.Retrieval([], "semantic"))

    def test_graph_expands_into_the_same_eight_chunk_budget(self):
        self.save(**{
            "seed.py": "import target\nneedle = 'needle needle needle needle needle needle'\n",
            "target.py": "def implementation():\n    return 1\n",
            "importer.py": "\nimport seed\n",
            **{f"filler{index}.py": f"needle = {index}\n" for index in range(10)},
        })
        seed, dependency, importer, *other = storage.all_search_chunks(self.database, REPOSITORY, SHA)
        with patch("codemap.search.semantic_search", return_value=[seed, *other]):
            hybrid = self.retrieve(mode="hybrid").hits
            graph = self.retrieve(mode="graph").hits
        self.assertEqual(len(hybrid), storage.SEARCH_LIMIT)
        self.assertEqual(len(graph), storage.SEARCH_LIMIT)
        self.assertTrue(set(hybrid).isdisjoint((dependency, importer)))
        self.assertTrue({dependency, importer}.issubset(graph))
        self.assertLessEqual(set(graph), {seed, dependency, importer, *other})

    def test_rebuilding_legacy_index_preserves_snapshot_data_and_history(self):
        source = "\n".join(["# Header"] * 36 + ["def marker():", "    return True"])
        self.save(**{"target.py": source})
        archived = [SourceFile("elsewhere.py", "value = 1\n")]
        storage.cache_snapshot(self.database, REPOSITORY, SECOND_SHA, archived)
        citation = storage.SourceRange("target.py", 37, 38)
        storage.save_question(self.database, REPOSITORY, SHA, "Where?", "Here.", [citation])
        group = storage.MapGroup("Target", "Target overview.", [citation])
        storage.save_map(self.database, REPOSITORY, SHA, [group])
        with closing(storage.connect(self.database)) as connection, connection:
            connection.execute("DROP TABLE source_chunk_format")
            connection.execute("DELETE FROM source_chunk")
            connection.execute("""
                INSERT INTO source_chunk (path, start_line, end_line, source, terms) VALUES (?, ?, ?, ?, ?)
            """, ("target.py", 25, 38, "\n".join(source.split("\n")[24:]), "marker"))

        storage.initialize(self.database)
        hit, = self.retrieve("marker", mode="text").hits
        self.assertEqual((hit.start_line, hit.end_line, hit.text), (37, 38, "def marker():\n    return True"))
        self.assertEqual(storage.saved_map(self.database, REPOSITORY, SHA), [group])
        entry, = storage.question_history(self.database, REPOSITORY, SHA)
        self.assertEqual((entry.question, entry.answer, entry.sources), ("Where?", "Here.", [citation]))
        storage.activate_snapshot(self.database, REPOSITORY, SECOND_SHA)
        self.assertEqual(storage.snapshot_python_files(self.database, REPOSITORY, SECOND_SHA), archived)
        storage.activate_snapshot(self.database, REPOSITORY, SHA)
        self.assertEqual(self.retrieve("marker", mode="text").hits, [hit])

    def test_embedding_endpoint_requires_exact_opt_in_for_compose_host(self):
        with patch.dict(os.environ, {
            "CODEMAP_EMBEDDING_MODEL": "test-model",
            "CODEMAP_OLLAMA_URL": "http://ollama:11434",
            "CODEMAP_OLLAMA_ALLOWED_HOST": "ollama",
        }):
            self.assertEqual(EmbeddingModel.configured().host, "ollama")
            with patch.dict(os.environ, {"CODEMAP_OLLAMA_URL": "http://ollama.example.invalid"}):
                with self.assertRaises(search.EmbeddingUnavailable):
                    EmbeddingModel.configured()
