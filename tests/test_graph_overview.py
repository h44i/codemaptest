import json
import os
import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient

from codemap import repository, storage
from codemap.app import create_app

SNAPSHOT = {"repository": "fixture/overview", "sha": "5" * 40}
FILES = [
    repository.SourceFile("pkg/__main__.py", '"""Запуск."""\nfrom pkg.analysis import run\nfrom pkg.report import show\n'),
    repository.SourceFile("pkg/analysis.py", "from pkg.errors import AppError\n\n\ndef run():\n    raise AppError()\n"),
    repository.SourceFile("pkg/report.py", "from pkg.errors import AppError\n\n\ndef show():\n    return AppError\n"),
    repository.SourceFile("pkg/errors.py", "class AppError(Exception):\n    pass\n"),
    repository.SourceFile("tests/test_analysis.py", "from pkg.analysis import run\n"),
]
# The model numbers files in the order of their paths without tests: __main__, analysis, errors, report.
OVERVIEW = {
    "files": [
        {"i": 0, "name": "Запуск из консоли", "role": "entry"},
        {"i": 1, "name": "Анализ данных", "role": "core"},
        {"i": 2, "name": "Ошибки программы", "role": "errors"},
        {"i": 3, "name": "Отчёт", "role": "output"},
        {"i": 3, "name": "Повтор", "role": "core"},
        {"i": 40, "name": "Выдуманный файл", "role": "core"},
    ],
    "groups": [
        {"name": "Запуск", "description": "Начало работы.", "files": [0, 40]},
        {"name": "Работа", "description": "Считает и сообщает.", "files": [1, 3, 0]},
    ],
    "reading_order": [0, 1, 40, 1],
}


def completion(result):
    return BytesIO(json.dumps({"choices": [{"message": {"content": json.dumps(result)}}]}).encode())


class GraphOverviewTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "CODEMAP_LLM_API_KEY": "sk-test", "CODEMAP_LLM_BASE_URL": "https://api.example.test",
            "CODEMAP_LLM_MODEL": "", "CODEMAP_PORTABLE": "",
        }))
        self.database = Path(self.enterContext(TemporaryDirectory())) / "overview.sqlite3"
        self.client = self.enterContext(TestClient(create_app(self.database)))
        storage.save_snapshot(self.database, **SNAPSHOT, files=FILES)
        self.transport = self.enterContext(patch("codemap.qa.urlopen"))
        self.prompts = []

        def reply(request, **_):
            self.prompts.append(json.loads(json.loads(request.data)["messages"][-1]["content"]))
            return completion(OVERVIEW)

        self.transport.side_effect = reply

    def get(self):
        return self.client.get("/map/graph-overview", params=SNAPSHOT)

    def test_graph_response_points_to_the_overview_endpoint_for_this_snapshot(self):
        url = self.client.get("/map/import-graph", params=SNAPSHOT).json()["overview_url"]
        parts = urlsplit(url)
        self.assertEqual(parts.path, "/map/graph-overview")
        self.assertEqual(parse_qs(parts.query), {"repository": [SNAPSHOT["repository"]], "sha": [SNAPSHOT["sha"]]})

    def test_model_sees_code_without_tests_and_answer_is_checked_against_real_files(self):
        data = self.get().json()
        self.assertTrue(data["available"])
        sent = self.prompts[0]["files"]
        self.assertEqual([item["path"] for item in sent], [
            "pkg/__main__.py", "pkg/analysis.py", "pkg/errors.py", "pkg/report.py",
        ])
        errors = sent[2]
        self.assertEqual((errors["imports"], errors["imported_by"]), (0, 2))
        self.assertEqual(sent[0]["doc"], "Запуск.")
        self.assertEqual(sent[0]["links"], [1, 3])

        overview = data["overview"]
        roles = {item["path"]: item["role"] for item in overview["files"]}
        # errors.py is imported by everybody, yet the model called it errors, not the foundation; a repeated or invented number is dropped
        self.assertEqual(roles, {
            "pkg/__main__.py": "entry", "pkg/analysis.py": "core", "pkg/errors.py": "errors", "pkg/report.py": "output",
        })
        groups = {group["name"]: group["paths"] for group in overview["groups"]}
        self.assertEqual(groups["Запуск"], ["pkg/__main__.py"])
        self.assertEqual(groups["Работа"], ["pkg/analysis.py", "pkg/report.py"])
        # a file the model forgot to place and the tests get groups of their own
        self.assertEqual(groups["Остальные файлы"], ["pkg/errors.py"])
        self.assertEqual(groups["Тесты"], ["tests/test_analysis.py"])
        self.assertEqual(overview["reading_order"], ["pkg/__main__.py", "pkg/analysis.py"])

    def test_graph_carries_the_saved_reading_so_it_is_drawn_complete_at_once(self):
        graph = self.client.get("/map/import-graph", params=SNAPSHOT).json()
        self.assertIsNone(graph["overview"])  # nothing is saved yet and the graph request never calls the model
        self.transport.assert_not_called()
        self.get()
        self.transport.reset_mock()
        graph = self.client.get("/map/import-graph", params=SNAPSHOT).json()
        self.assertEqual(graph["overview"]["files"][0]["name"], "Запуск из консоли")
        self.transport.assert_not_called()

    def test_workspace_gives_the_address_the_page_waits_on_before_it_opens_a_project(self):
        urls = self.client.get("/workspace", params=SNAPSHOT, headers={"Accept": "application/json"})
        self.assertEqual(urls.status_code, 200)
        self.assertTrue(urls.json()["urls"]["overview"].endswith("/map/graph-overview"))

    def test_second_request_comes_from_the_cache_without_calling_the_model(self):
        self.get()
        self.transport.reset_mock()
        again = self.get().json()
        self.assertEqual(again["overview"]["files"][0]["name"], "Запуск из консоли")
        self.transport.assert_not_called()

    def test_without_a_key_nothing_is_sent_and_the_reason_is_explained(self):
        with patch.dict(os.environ, {"CODEMAP_LLM_API_KEY": "", "CODEMAP_LLM_PROVIDER": "cloud"}):
            data = self.get().json()
        self.assertFalse(data["available"])
        self.assertIn("ключ", data["reason"])
        self.transport.assert_not_called()

    def test_malformed_model_reply_is_a_clear_error_and_is_not_cached(self):
        self.transport.side_effect = lambda *_, **__: completion({"files": []})
        self.assertEqual(self.get().status_code, 502)
        self.transport.side_effect = lambda *_, **__: completion(OVERVIEW)
        self.assertEqual(self.get().status_code, 200)

    def test_changed_snapshot_is_reported(self):
        storage.save_snapshot(self.database, SNAPSHOT["repository"], "6" * 40, FILES)
        self.assertEqual(self.get().status_code, 409)


if __name__ == "__main__":
    unittest.main()
