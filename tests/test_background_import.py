import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from fastapi.testclient import TestClient

from codemap import repository, storage
from codemap.app import create_app


class BackgroundImportTest(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(TemporaryDirectory())) / "background.sqlite3"
        self.client = self.enterContext(TestClient(create_app(self.database)))
        self.old = {"repository": "fixture/first", "sha": "a" * 40}
        storage.save_snapshot(self.database, **self.old, files=[repository.SourceFile("first.py", "FIRST = True\n")])

    def wait_for_job(self, status_url):
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            current = self.client.get(status_url)
            self.assertEqual(current.status_code, 200)
            if current.json()["stage"] in {"ready", "failed"}:
                return current.json()
            time.sleep(0.01)
        self.fail("Background import did not finish")

    def test_import_waits_in_background_and_reopens_saved_snapshots(self):
        started = Event()
        finish = Event()
        new_sha = "b" * 40

        def background_load(_remote, update):
            update("cloning")
            started.set()
            if not finish.wait(timeout=3):
                raise repository.ImportFailure("fixture timeout", 502)
            return new_sha, [repository.SourceFile("second.py", "SECOND = True\n")]

        payload = {"url": "https://github.com/fixture/second"}
        with patch("codemap.import_jobs.load_snapshot", side_effect=background_load):
            try:
                response = self.client.post("/import/jobs", json=payload)
                self.assertEqual(response.status_code, 202)
                self.assertTrue(started.wait(timeout=1))
                status_url = response.headers["location"]
                self.assertEqual(self.client.get(status_url).json()["stage"], "cloning")
                self.assertEqual(self.client.post("/import/jobs", json=payload).json()["id"], response.json()["id"])
                self.assertIn("first.py", self.client.get("/").text)
            finally:
                finish.set()
            job = self.wait_for_job(status_url)

        self.assertEqual((job["stage"], job["sha"]), ("ready", new_sha))
        self.assertEqual(storage.active_snapshot(self.database).sha, self.old["sha"])
        self.assertIn("Сохранённые снимки", self.client.get("/").text)
        cached = {"repository": "fixture/second", "sha": new_sha}
        with patch("codemap.repository.clone_repository", side_effect=AssertionError("unexpected clone")):
            page = self.client.post("/snapshots/open", data=cached)
            self.assertIn("second.py", page.text)
            self.assertIn("first.py", self.client.post("/snapshots/open", data=self.old).text)

    def test_failed_import_keeps_current_snapshot(self):
        with patch("codemap.import_jobs.load_snapshot", side_effect=repository.ImportFailure("fixture unavailable", 404)):
            response = self.client.post("/import/jobs", json={"url": "https://github.com/fixture/missing"})
            job = self.wait_for_job(response.headers["location"])
        self.assertEqual((job["stage"], job["message"]), ("failed", "fixture unavailable"))
        self.assertEqual(storage.active_snapshot(self.database).sha, self.old["sha"])
        self.assertEqual(self.client.post("/import/jobs", json={"url": "https://example.com/a/b"}).status_code, 422)

    def test_a_completed_first_import_can_be_opened_after_leaving_the_page(self):
        database = self.database.with_name("first-import.sqlite3")
        with TestClient(create_app(database)) as fresh_client:
            storage.cache_snapshot(database, **self.old, files=[repository.SourceFile("first.py", "FIRST = True\n")])
            page = fresh_client.get("/")
            self.assertIn("Выберите снимок", page.text)
            self.assertIn(self.old["repository"], page.text)
            self.assertIn("first.py", fresh_client.post("/snapshots/open", data=self.old).text)
