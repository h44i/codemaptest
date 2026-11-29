import sqlite3
import subprocess
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from uuid import uuid4

from codemap import repository, storage


def load_snapshot(
    remote: repository.Repository, update: Callable[[str], None] | None = None,
) -> tuple[str, list[repository.SourceFile]]:
    try:
        with TemporaryDirectory(prefix="codemap-") as temporary:
            if update:
                update("cloning")
            checkout = repository.clone_repository(remote, Path(temporary))
            sha = repository.snapshot_sha(checkout)
            if update:
                update("reading")
            return sha, repository.read_sources(checkout, sha)
    except (OSError, subprocess.SubprocessError) as error:
        raise repository.ImportFailure("Не удалось прочитать снимок Git. Повторите импорт.", 502) from error


@dataclass(frozen=True)
class ImportJob:
    id: str
    repository: str
    stage: str = "queued"
    sha: str | None = None
    message: str | None = None


class ImportJobs:
    def __init__(self, database: Path):
        self.database = database
        self._lock = Lock()
        self._jobs: dict[str, ImportJob] = {}
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="codemap-import")

    def start(self, remote: repository.Repository) -> ImportJob:
        with self._lock:
            pending = [job for job in self._jobs.values() if job.stage not in {"ready", "failed"}]
            duplicate = next((job for job in pending if job.repository == remote.name), None)
            if duplicate:
                return duplicate
            if len(pending) >= 3:
                raise repository.ImportFailure("Очередь импорта заполнена. Повторите чуть позже.", 429)
            if len(self._jobs) >= 24:
                oldest = next(job.id for job in self._jobs.values() if job.stage in {"ready", "failed"})
                del self._jobs[oldest]
            job = ImportJob(uuid4().hex, remote.name)
            self._jobs[job.id] = job
            self._executor.submit(self._run, job.id, remote)
            return job

    def get(self, job_id: str) -> ImportJob | None:
        with self._lock:
            return self._jobs.get(job_id)

    def _update(self, job_id: str, stage: str, *, sha: str | None = None, message: str | None = None) -> None:
        with self._lock:
            self._jobs[job_id] = replace(self._jobs[job_id], stage=stage, sha=sha, message=message)

    def _run(self, job_id: str, remote: repository.Repository) -> None:
        try:
            sha, files = load_snapshot(remote, lambda stage: self._update(job_id, stage))
            self._update(job_id, "saving")
            storage.cache_snapshot(self.database, remote.name, sha, files)
        except repository.ImportFailure as error:
            self._update(job_id, "failed", message=str(error))
        except sqlite3.Error:
            self._update(job_id, "failed", message="Не удалось сохранить снимок в SQLite. Повторите импорт.")
        else:
            self._update(job_id, "ready", sha=sha)

    def close(self) -> None:
        self._executor.shutdown(wait=True, cancel_futures=True)
