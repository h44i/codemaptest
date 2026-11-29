import os
import re
import shutil
import sqlite3
import subprocess
import unittest
from contextlib import closing
from html import unescape
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from codemap import repository, storage
from codemap.app import create_app

FIXTURE = Path(__file__).parent / "fixture"
URL = "https://github.com/codemap-fixture/sample"
EXPECTED_FILES = ["README.md", "pyproject.toml", "src/README.md", "src/sample/limits.py", "src/sample/report #1.py"]
HIGHLIGHT_SOURCE = (
    '\r\n'
    'def пример():\r\n'
    '    """Первая строка.\r\n'
    '\r\n'
    '    Вторая строка.\r\n'
    '    """\r\n'
    '    # Комментарий\r\n'
    '    return "<значение>"\r\n'
    '\r\n'
)


class StageOneTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = cls.enterClassContext(TemporaryDirectory(prefix="codemap-tests-"))
        cls.checkout = Path(temporary) / "fixture"
        shutil.copytree(FIXTURE, cls.checkout, ignore=shutil.ignore_patterns("__pycache__"))
        # Keep a fixed commit identity even when the fixture is checked out with CRLF.
        for path in cls.checkout.rglob("*"):
            if path.is_file():
                path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
        env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}
        env.update(
            GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
            GIT_AUTHOR_DATE="2026-11-28T12:00:00+00:00",
            GIT_COMMITTER_DATE="2026-11-28T12:00:00+00:00",
        )
        commands = [
            ["init", "--template=", "--initial-branch=main", "--object-format=sha1"],
            ["-c", "core.autocrlf=false", "add", "--", "."],
            ["-c", "user.name=CodeMap Fixture", "-c", "user.email=fixture@example.invalid",
             "commit", "--no-gpg-sign", "-m", "CodeMap test fixture"],
        ]
        for args in commands:
            subprocess.run(["git", *args], cwd=cls.checkout, env=env, check=True, capture_output=True)
        cls.sha = repository.snapshot_sha(cls.checkout)

    def setUp(self):
        self.database = Path(self.enterContext(TemporaryDirectory())) / "snapshot.sqlite3"
        self.client = self.enterContext(TestClient(create_app(self.database)))
        self.clone = self.enterContext(patch("codemap.repository.clone_repository", return_value=self.checkout))

    def import_fixture(self):
        response = self.client.post("/import", data={"url": URL}, follow_redirects=False)
        self.assertEqual(response.status_code, 303, response.text)
        self.assertTrue(response.headers["location"].endswith("/"))
        return self.client.get("/")

    def test_initial_page(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("Снимков пока нет", response.text)
        self.assertIn('name="url"', response.text)
        self.clone.assert_not_called()

    def test_import_paths_text_and_permalinks(self):
        response = self.import_fixture()
        self.assertIn("codemap-fixture/sample", response.text)
        self.assertIn(self.sha, response.text)
        self.assertIn('<h2 id="file-title"><code>README.md</code></h2>', response.text)
        self.assertIn("This small repository converts a string", response.text)
        self.assertIn(f"{URL}/blob/{self.sha}/README.md", response.text)
        snapshot = storage.active_snapshot(self.database)
        self.assertEqual(snapshot.paths, EXPECTED_FILES)
        with closing(sqlite3.connect(self.database)) as connection:
            (source,) = connection.execute(
                "SELECT source FROM source_file WHERE path = ?", ("src/sample/limits.py",)
            ).fetchone()
        self.assertEqual(source, (FIXTURE / "src/sample/limits.py").read_text(encoding="utf-8"))

    def test_view_file_and_return_to_tree(self):
        self.import_fixture()
        self.clone.reset_mock()
        path = "src/sample/report #1.py"
        response = self.client.get("/", params={"file": path})
        self.assertIn(f'<h2 id="file-title"><code>{path}</code></h2>', response.text)
        self.assertIn("DESCRIPTION", response.text)
        self.assertIn(f"{URL}/blob/{self.sha}/src/sample/report%20%231.py", response.text)
        self.assertIn('data-mobile-view="file"', response.text)

        back = self.client.get("/", params={"file": path, "view": "tree"})
        self.assertIn('data-mobile-view="tree"', back.text)
        self.assertIn(f'<h2 id="file-title"><code>{path}</code></h2>', back.text)

        failed_import = self.client.post("/import", params={"file": path}, data={"url": ""})
        self.assertEqual(failed_import.status_code, 422)
        self.assertIn(f'<h2 id="file-title"><code>{path}</code></h2>', failed_import.text)
        self.assertIn('data-mobile-view="file"', failed_import.text)
        self.clone.assert_not_called()

    def test_view_defaults_to_python_and_preserves_source_lines(self):
        storage.save_snapshot(self.database, "codemap-fixture/sample", self.sha, [
            repository.SourceFile("pyproject.toml", "[project]\n"),
            repository.SourceFile("src/first.py", HIGHLIGHT_SOURCE),
            repository.SourceFile("src/second.py", ""),
        ])
        response = self.client.get("/", params={"file": "missing.py"})
        self.assertIn('<h2 id="file-title"><code>src/first.py</code></h2>', response.text)
        gutter = response.text.partition('<pre class="source-gutter" aria-hidden="true">')[2].partition("</pre>")[0]
        self.assertEqual(gutter.splitlines(), [str(line) for line in range(1, 10)])
        highlighted = response.text.partition('<pre class="source-code"><code>')[2].partition("</code></pre>")[0]
        rendered = unescape(re.sub(r"</?span(?: [^<>]*)?>", "", highlighted))
        with self.subTest("начальная пустая строка и остальные переносы"):
            self.assertEqual(rendered, HIGHLIGHT_SOURCE.replace("\r\n", "\n"))
            self.assertTrue(rendered.startswith("\ndef "))
        with self.subTest("многострочный docstring"):
            strings = "".join(re.findall(r'<span class="syntax-string">(.*?)</span>', highlighted, re.DOTALL))
            self.assertIn("Первая строка.\n\n    Вторая строка.", strings)
        with self.subTest("кириллица и оформление токенов"):
            self.assertIn('<span class="syntax-keyword">def</span>', highlighted)
            self.assertIn('<span class="syntax-function">пример</span>', highlighted)
            self.assertIn('<span class="syntax-comment"># Комментарий</span>', highlighted)
            self.assertIn("&lt;значение&gt;", highlighted)
        empty = self.client.get("/", params={"file": "src/second.py"})
        self.assertIn("Файл пуст.", empty.text)
        self.clone.assert_not_called()

    def test_same_commit_uses_existing_rows(self):
        self.import_fixture()
        before = self.database.read_bytes()
        self.import_fixture()
        self.assertEqual(self.database.read_bytes(), before)

    def test_bad_input_preserves_snapshot(self):
        self.import_fixture()
        self.clone.reset_mock()
        for url in ("", "http://github.com/pallets/click", "https://github.com.evil.example/team/project",
                    "https://github.com/team/project/tree/main", "https://github.com/team/project?tab=readme"):
            with self.subTest(url=url):
                response = self.client.post("/import", data={"url": url})
                self.assertEqual(response.status_code, 422)
                self.assertIn('role="alert"', response.text)
                self.assertIn(self.sha, response.text)
        self.clone.assert_not_called()

    def test_limits_and_unavailable_repository_preserve_snapshot(self):
        self.import_fixture()
        self.clone.side_effect = repository.ImportFailure("Репозиторий недоступен.", 404)
        response = self.client.post("/import", data={"url": URL})
        self.assertEqual(response.status_code, 404)
        self.assertIn(self.sha, response.text)
        self.clone.side_effect = None
        for name, limit, message in (("MAX_FILES", 4, "Слишком много файлов"), ("MAX_BYTES", 100, "Слишком много текста")):
            with self.subTest(limit=name), patch.object(repository, name, limit):
                response = self.client.post("/import", data={"url": URL})
                self.assertEqual(response.status_code, 413)
                self.assertIn(message, response.text)
                self.assertIn(self.sha, response.text)

    def test_failed_write_rolls_back(self):
        self.import_fixture()
        file = repository.SourceFile("duplicate.py", "pass\n")
        with self.assertRaises(sqlite3.IntegrityError):
            storage.save_snapshot(self.database, "fixture/new", "0" * 40, [file, file])
        snapshot = storage.active_snapshot(self.database)
        self.assertEqual((snapshot.sha, snapshot.paths), (self.sha, EXPECTED_FILES))

    def test_restart_restores_snapshot(self):
        self.import_fixture()
        self.client.close()
        self.clone.reset_mock()
        with TestClient(create_app(self.database)) as restarted:
            response = restarted.get("/")
        self.assertIn(self.sha, response.text)
        self.assertIn("limits.py", response.text)
        self.clone.assert_not_called()
