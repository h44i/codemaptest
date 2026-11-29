import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch

from codemap import storage
from codemap.repository import SourceFile


REPOSITORY = "fixture/catalog"
FIRST = "1" * 40
SECOND = "2" * 40
THIRD = "3" * 40
FIRST_FILES = [
    SourceFile("z #1.py", "# exact\r\nfirst_value = 1\r\n"),
    SourceFile("a.py", "first_value = 1\n"),
    SourceFile("empty.py", ""),
]
SECOND_FILES = [SourceFile("a.py", "second_value = 2\n")]
THIRD_FILES = [SourceFile("third.py", "third_value = 3\n")]


class SnapshotCatalogTest(unittest.TestCase):
    def setUp(self):
        self.database = Path(self.enterContext(TemporaryDirectory())) / "catalog.sqlite3"
        storage.initialize(self.database)

    def test_reactivation_restores_exact_files_search_order_history_and_map(self):
        storage.save_snapshot(self.database, REPOSITORY, FIRST, FIRST_FILES)
        first_chunks = storage.all_search_chunks(self.database, REPOSITORY, FIRST)
        source = storage.SourceRange("z #1.py", 2, 2)
        storage.save_question(self.database, REPOSITORY, FIRST, "Where?", "Here.", [source])
        groups = [storage.MapGroup("Каталог", "Начало", [source])]
        storage.save_map(self.database, REPOSITORY, FIRST, groups)
        storage.save_snapshot(self.database, REPOSITORY, SECOND, SECOND_FILES)

        self.assertEqual(storage.list_snapshots(self.database), [
            storage.SnapshotSummary(REPOSITORY, SECOND, True),
            storage.SnapshotSummary(REPOSITORY, FIRST, False),
        ])
        with self.assertRaises(storage.StaleSnapshot):
            storage.search_snapshot(self.database, REPOSITORY, FIRST, '"first_value"')

        storage.activate_snapshot(self.database, REPOSITORY, FIRST)

        self.assertEqual(storage.list_snapshots(self.database), [
            storage.SnapshotSummary(REPOSITORY, FIRST, True),
            storage.SnapshotSummary(REPOSITORY, SECOND, False),
        ])
        snapshot = storage.active_snapshot(self.database, "z #1.py")
        self.assertEqual(snapshot.selected_file, FIRST_FILES[0])
        self.assertEqual(snapshot.paths, ["a.py", "empty.py", "z #1.py"])
        self.assertEqual(storage.all_search_chunks(self.database, REPOSITORY, FIRST), first_chunks)
        self.assertEqual(len(storage.search_snapshot(self.database, REPOSITORY, FIRST, '"first_value"')), 2)
        self.assertEqual(storage.search_snapshot(self.database, REPOSITORY, FIRST, '"second_value"'), [])
        (entry,) = storage.question_history(self.database, REPOSITORY, FIRST)
        self.assertEqual((entry.question, entry.answer, entry.sources), ("Where?", "Here.", [source]))
        self.assertEqual(storage.saved_map(self.database, REPOSITORY, FIRST), groups)

    def test_background_cache_preserves_active_and_retries_are_idempotent(self):
        other = "fixture/other"
        storage.cache_snapshot(self.database, REPOSITORY, FIRST, FIRST_FILES)
        self.assertIsNone(storage.active_snapshot(self.database))
        storage.activate_snapshot(self.database, REPOSITORY, FIRST)
        storage.cache_snapshot(self.database, REPOSITORY, FIRST, SECOND_FILES)
        storage.cache_snapshot(self.database, REPOSITORY, SECOND, SECOND_FILES)
        storage.cache_snapshot(self.database, other, FIRST, THIRD_FILES)
        storage.cache_snapshot(self.database, REPOSITORY, SECOND, THIRD_FILES)

        self.assertEqual(storage.list_snapshots(self.database), [
            storage.SnapshotSummary(REPOSITORY, FIRST, True),
            storage.SnapshotSummary(other, FIRST, False),
            storage.SnapshotSummary(REPOSITORY, SECOND, False),
        ])
        self.assertEqual(storage.active_snapshot(self.database, "z #1.py").selected_file, FIRST_FILES[0])
        storage.activate_snapshot(self.database, REPOSITORY, SECOND)
        self.assertEqual(storage.active_snapshot(self.database).selected_file, SECOND_FILES[0])
        storage.activate_snapshot(self.database, other, FIRST)
        self.assertEqual(storage.active_snapshot(self.database).selected_file, THIRD_FILES[0])

    def test_failed_switch_and_failed_cache_leave_catalog_unchanged(self):
        storage.save_snapshot(self.database, REPOSITORY, FIRST, FIRST_FILES)
        storage.cache_snapshot(self.database, REPOSITORY, SECOND, SECOND_FILES)
        before = storage.list_snapshots(self.database)

        with self.assertRaises(sqlite3.IntegrityError):
            storage.cache_snapshot(self.database, REPOSITORY, THIRD, THIRD_FILES * 2)
        with self.assertRaises(storage.StaleSnapshot):
            storage.activate_snapshot(self.database, REPOSITORY, THIRD)
        with patch.object(storage, "index_files", side_effect=sqlite3.OperationalError("indexing failed")):
            with self.assertRaisesRegex(sqlite3.OperationalError, "indexing failed"):
                storage.activate_snapshot(self.database, REPOSITORY, SECOND)

        self.assertEqual(storage.list_snapshots(self.database), before)
        self.assertTrue(storage.search_snapshot(self.database, REPOSITORY, FIRST, '"first_value"'))
        storage.activate_snapshot(self.database, REPOSITORY, SECOND)
        self.assertEqual(storage.active_snapshot(self.database).selected_file, SECOND_FILES[0])

    def test_refresh_adds_markdown_to_existing_active_and_archived_snapshots_without_replacing_sources(self):
        storage.save_snapshot(self.database, REPOSITORY, FIRST, FIRST_FILES)
        storage.save_question(self.database, REPOSITORY, FIRST, "Existing question", None, [])
        guide = SourceFile("docs/guide.md", "# Importing Markdown\n")
        storage.cache_snapshot(self.database, REPOSITORY, FIRST, [guide, SourceFile(FIRST_FILES[0].path, "changed source")])
        storage.cache_snapshot(self.database, REPOSITORY, FIRST, [guide])
        self.assertEqual(storage.active_snapshot(self.database, FIRST_FILES[0].path).selected_file, FIRST_FILES[0])
        self.assertEqual(storage.active_snapshot(self.database, guide.path).selected_file, guide)
        self.assertTrue(storage.search_snapshot(self.database, REPOSITORY, FIRST, '"Markdown"'))

        storage.save_snapshot(self.database, REPOSITORY, SECOND, SECOND_FILES)
        notes = SourceFile("docs/notes.markdown", "# Notes\n")
        storage.cache_snapshot(self.database, REPOSITORY, FIRST, [notes, guide])
        storage.activate_snapshot(self.database, REPOSITORY, FIRST)
        self.assertEqual(storage.active_snapshot(self.database, notes.path).selected_file, notes)
        self.assertEqual([entry.question for entry in storage.question_history(self.database, REPOSITORY, FIRST)], ["Existing question"])

    def test_initialize_migrates_an_existing_active_snapshot(self):
        storage.save_snapshot(self.database, REPOSITORY, FIRST, FIRST_FILES)
        storage.save_question(self.database, REPOSITORY, FIRST, "Existing question", None, [])
        with closing(storage.connect(self.database)) as connection, connection:
            connection.execute("DROP TABLE archived_source")
            connection.execute("DROP TABLE snapshot_archive")

        storage.initialize(self.database)

        self.assertEqual(storage.list_snapshots(self.database), [storage.SnapshotSummary(REPOSITORY, FIRST, True)])
        storage.save_snapshot(self.database, REPOSITORY, SECOND, SECOND_FILES)
        storage.initialize(self.database)
        storage.activate_snapshot(self.database, REPOSITORY, FIRST)
        (entry,) = storage.question_history(self.database, REPOSITORY, FIRST)
        self.assertEqual(entry.question, "Existing question")
        self.assertEqual(storage.active_snapshot(self.database, "z #1.py").selected_file, FIRST_FILES[0])

    def test_cache_and_activate_can_finish_concurrently(self):
        storage.save_snapshot(self.database, REPOSITORY, FIRST, FIRST_FILES)
        storage.cache_snapshot(self.database, REPOSITORY, SECOND, SECOND_FILES)
        ready = Barrier(2, timeout=5)

        def cache_third():
            ready.wait()
            storage.cache_snapshot(self.database, REPOSITORY, THIRD, THIRD_FILES)

        def activate_second():
            ready.wait()
            storage.activate_snapshot(self.database, REPOSITORY, SECOND)

        with ThreadPoolExecutor(max_workers=2) as executor:
            cache = executor.submit(cache_third)
            activation = executor.submit(activate_second)
            cache.result(timeout=10)
            activation.result(timeout=10)

        self.assertEqual(set(storage.list_snapshots(self.database)), {
            storage.SnapshotSummary(REPOSITORY, FIRST, False),
            storage.SnapshotSummary(REPOSITORY, SECOND, True),
            storage.SnapshotSummary(REPOSITORY, THIRD, False),
        })
        self.assertEqual(storage.active_snapshot(self.database).selected_file, SECOND_FILES[0])
        storage.activate_snapshot(self.database, REPOSITORY, THIRD)
        self.assertEqual(storage.active_snapshot(self.database).selected_file, THIRD_FILES[0])
