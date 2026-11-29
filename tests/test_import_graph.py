import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient

from codemap import dependencies, repository, storage
from codemap.app import create_app


class ImportGraphTest(unittest.TestCase):
    def test_imports_resolve_only_to_python_files_in_the_snapshot(self):
        sources = {
            "src/demo/__init__.py": "",
            "src/demo/main.py": (
                "import demo.helpers as helpers, requests\n"
                "from . import helpers\n"
                "from .sub import runner\n"
                "from demo.helpers import calculate\n"
                "from __future__ import annotations\n"
                "# import demo.broken\n"
                "text = 'import demo.broken'\n"
            ),
            "src/demo/helpers.py": "def calculate(): return 1\n",
            "src/demo/sub/runner.py": "from ..helpers import calculate\n",
            "src/demo/broken.py": "def incomplete(\n",
            "tests/test_demo.py": "from demo import main\n",
        }
        files = [repository.SourceFile(path, text) for path, text in sources.items()]
        self.assertEqual(dependencies.import_edges(files), [
            dependencies.ImportEdge("src/demo/main.py", "src/demo/helpers.py", [1, 2, 4]),
            dependencies.ImportEdge("src/demo/main.py", "src/demo/sub/runner.py", [3]),
            dependencies.ImportEdge("src/demo/sub/runner.py", "src/demo/helpers.py", [1]),
            dependencies.ImportEdge("tests/test_demo.py", "src/demo/main.py", [1]),
        ])

    def test_graph_uses_active_commit_and_links_to_python_nodes(self):
        database = Path(self.enterContext(TemporaryDirectory())) / "graph.sqlite3"
        client = self.enterContext(TestClient(create_app(database)))
        snapshot = {"repository": "fixture/graph", "sha": "1" * 40}
        files = [
            repository.SourceFile("README.md", "# Demo"),
            repository.SourceFile("demo.py", "VALUE = 1\n"),
            repository.SourceFile("tools/runner #1.py", "\nimport demo\n"),
            repository.SourceFile("broken.py", "def incomplete(\n"),
        ]
        storage.save_snapshot(database, **snapshot, files=files)

        result = client.get("/map/import-graph", params=snapshot)
        self.assertEqual(result.status_code, 200)
        data = result.json()
        self.assertEqual([node["path"] for node in data["nodes"]], ["broken.py", "demo.py", "tools/runner #1.py"])
        ranks = {node["path"]: node["rank"] for node in data["nodes"]}
        self.assertGreater(ranks["demo.py"], ranks["tools/runner #1.py"])
        self.assertAlmostEqual(sum(ranks.values()), 1)
        self.assertEqual(data["edges"], [{"source": "tools/runner #1.py", "target": "demo.py", "lines": [2]}])
        url = data["nodes"][-1]["file_url"]
        self.assertEqual(parse_qs(urlsplit(url).query), {
            "file": ["tools/runner #1.py"], "repository": [snapshot["repository"]], "sha": [snapshot["sha"]],
        })
        self.assertIn(f"/blob/{snapshot['sha']}/tools/runner%20%231.py", client.get(url).text)

        storage.save_snapshot(database, snapshot["repository"], "2" * 40, files)
        self.assertEqual(client.get("/map/import-graph", params=snapshot).status_code, 409)
        self.assertEqual(client.get(url).status_code, 409)
