import unittest
from pathlib import Path
from re import escape
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from codemap import repository, search, storage
from codemap.app import create_app


class DiscoveryTest(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(TemporaryDirectory())) / "search.sqlite3"
        self.client = self.enterContext(TestClient(create_app(self.database)))
        self.snapshot = {"repository": "fixture/discovery", "sha": "a" * 40}
        files = [
            repository.SourceFile("cli.py", 'from helpers import validate\nif __name__ == "__main__":\n    validate()\n'),
            repository.SourceFile("helpers.py", 'def validate():\n    """Validate the input."""\n    return True\n'),
        ]
        storage.save_snapshot(self.database, **self.snapshot, files=files)

    def test_search_returns_highlightable_ranges_for_the_requested_snapshot(self):
        response = self.client.get("/search", params={**self.snapshot, "query": "validate", "mode": "text"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        hit = next(hit for hit in response.json()["hits"] if hit["path"] == "helpers.py")
        self.assertEqual((hit["start_line"], hit["end_line"]), (1, 3))
        self.assertIn("def validate()", hit["text"])
        self.assertIn(["syntax-keyword", "def"], hit["fragments"])
        self.assertEqual("".join(text for _, text in hit["fragments"]), hit["text"])
        self.assertIn(f'/blob/{self.snapshot["sha"]}/helpers.py#L1-L3', hit["github_url"])
        self.assertIn('class="source-range"', self.client.get(hit["file_url"]).text)
        self.assertEqual(self.client.get("/search", params={**self.snapshot, "query": " "}).status_code, 422)

    def test_guide_links_to_startup_and_orders_dependencies(self):
        response = self.client.get("/guide", params=self.snapshot)
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["entry_points"][0]["source"]["start_line"], 2)
        self.assertEqual([item["source"]["path"] for item in data["reading_order"]], ["cli.py", "helpers.py"])
        self.assertEqual(self.client.get(data["entry_points"][0]["source"]["file_url"]).status_code, 200)
        self.assertEqual(self.client.get("/guide", params={**self.snapshot, "sha": "b" * 40}).status_code, 409)

    def test_default_semantic_search_falls_back_to_keyword_search(self):
        params = {**self.snapshot, "query": "validate"}
        with patch("codemap.search.semantic_search", side_effect=search.EmbeddingUnavailable("Unavailable")) as semantic:
            response = self.client.get("/search", params=params)
            semantic.assert_called_once()
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["mode_used"], "text")
            self.assertTrue(response.json()["fallback"])
            self.assertTrue(response.json()["hits"])

    def test_page_versions_browser_assets_together(self):
        page = self.client.get("/").text
        for name in ("style.css", "theme-init.js", "theme.css", "markdown.css", "workspace.mjs", "import-graph.mjs"):
            self.assertRegex(page, rf'/static/{escape(name)}\?v=[a-f0-9]{{12}}"')
            self.assertEqual(self.client.get(f"/static/{name}").status_code, 200)

    def test_workspace_returns_pinned_file_and_highlight_for_react_navigation(self):
        response = self.client.get("/workspace", params={**self.snapshot, "file": "helpers.py", "start_line": 2, "end_line": 3})
        self.assertEqual(response.status_code, 200)
        view = response.json()
        self.assertEqual(view["selected"]["path"], "helpers.py")
        self.assertEqual(view["selected"]["range"], [2, 3])
        self.assertIn(["syntax-keyword", "def"], view["selected"]["fragments"])
        self.assertIn(self.snapshot["sha"], view["selected"]["github_url"])

    def test_delete_removes_only_a_saved_snapshot(self):
        prior = {**self.snapshot, "sha": "c" * 40}
        storage.cache_snapshot(self.database, **prior, files=[repository.SourceFile("prior.py", "old = True\n")])
        self.assertEqual(self.client.delete("/snapshots", params=self.snapshot).status_code, 409)
        self.assertEqual(self.client.delete("/snapshots", params=prior).status_code, 204)
        self.assertEqual(self.client.post("/workspace/open", json=prior).status_code, 409)
        self.assertEqual(self.client.get("/workspace").json()["snapshot"]["sha"], self.snapshot["sha"])
