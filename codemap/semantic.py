import heapq
import http.client
import ipaddress
import json
import math
import os
from array import array
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

from codemap import storage


BATCH_SIZE = 16
MAX_RESPONSE_BYTES = 3_000_000
MAX_DIMENSIONS = 4096
VECTOR_CACHE_BYTES = 32 * 1024 * 1024
SEARCH_TIMEOUT = 45.0


class EmbeddingUnavailable(Exception):
    pass


def _allowed_host(host: str) -> bool:
    if host == os.getenv("CODEMAP_OLLAMA_ALLOWED_HOST", "").strip().lower():
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


@dataclass(frozen=True)
class EmbeddingModel:
    name: str
    scheme: str
    host: str
    port: int | None
    base_path: str

    @classmethod
    def configured(cls) -> "EmbeddingModel":
        name = os.getenv("CODEMAP_EMBEDDING_MODEL", "").strip()
        if not name:
            raise EmbeddingUnavailable("Задайте CODEMAP_EMBEDDING_MODEL для семантического поиска.")
        try:
            endpoint = urlsplit(os.getenv("CODEMAP_OLLAMA_URL", "http://127.0.0.1:11434").strip())
            host = "127.0.0.1" if endpoint.hostname == "localhost" else endpoint.hostname
            if (
                endpoint.scheme not in {"http", "https"} or not host or not _allowed_host(host)
                or endpoint.username is not None or endpoint.query or endpoint.fragment
            ):
                raise ValueError
            return cls(name, endpoint.scheme, host, endpoint.port, endpoint.path.rstrip("/"))
        except ValueError as error:
            raise EmbeddingUnavailable("Для поиска укажите локальный адрес Ollama в CODEMAP_OLLAMA_URL.") from error

    def request_json(self, path: str, deadline: float, payload: dict | None = None) -> object:
        timeout = deadline - monotonic()
        if timeout <= 0:
            raise EmbeddingUnavailable("Семантический поиск не уложился в отведённое время.")

        # Connect directly to the configured host without following redirects or using a proxy.
        connection_type = http.client.HTTPSConnection if self.scheme == "https" else http.client.HTTPConnection
        try:
            with closing(connection_type(self.host, port=self.port, timeout=timeout)) as connection:
                body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
                method = "POST" if body is not None else "GET"
                connection.request(method, self.base_path + path, body, {"Content-Type": "application/json"})
                with connection.getresponse() as response:
                    if response.status != 200:
                        raise EmbeddingUnavailable("Локальный Ollama не смог выполнить запрос к модели эмбеддингов.")
                    data = response.read(MAX_RESPONSE_BYTES + 1)
            if monotonic() >= deadline:
                raise EmbeddingUnavailable("Семантический поиск не уложился в отведённое время.")
            if len(data) > MAX_RESPONSE_BYTES:
                raise ValueError
            return json.loads(data)
        except TimeoutError as error:
            raise EmbeddingUnavailable("Семантический поиск не уложился в отведённое время.") from error
        except (OSError, http.client.HTTPException, ValueError, RecursionError) as error:
            raise EmbeddingUnavailable("Проверьте, что локальный Ollama запущен и поддерживает эмбеддинги.") from error

    def digest(self, deadline: float) -> str:
        response = self.request_json("/api/tags", deadline)
        name = self.name if ":" in self.name.rsplit("/", 1)[-1] else f"{self.name}:latest"
        models = response.get("models") if isinstance(response, dict) else None
        if isinstance(models, list):
            for model in models:
                if isinstance(model, dict) and model.get("name") == name:
                    if model.get("remote_host") or model.get("remote_model"):
                        raise EmbeddingUnavailable("Для семантического поиска нужна локальная модель Ollama.")
                    digest = model.get("digest")
                    if isinstance(digest, str) and digest:
                        return digest
        raise EmbeddingUnavailable("Модель из CODEMAP_EMBEDDING_MODEL не найдена в локальном Ollama.")

    def embed(self, texts: list[str], deadline: float) -> list[array]:
        response = self.request_json("/api/embed", deadline, {"model": self.name, "input": texts})
        vectors = response.get("embeddings") if isinstance(response, dict) else None
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise EmbeddingUnavailable("Локальный Ollama вернул неверное число эмбеддингов.")
        return [normalize(vector) for vector in vectors]


def normalize(vector: object) -> array:
    try:
        if not isinstance(vector, list) or not 1 <= len(vector) <= MAX_DIMENSIONS:
            raise ValueError
        if not all(type(value) in (int, float) and math.isfinite(value) for value in vector):
            raise ValueError
        length = math.hypot(*vector)
        if not length or not math.isfinite(length):
            raise ValueError
        return array("f", (value / length for value in vector))
    except (ValueError, OverflowError) as error:
        raise EmbeddingUnavailable("Локальный Ollama вернул некорректный эмбеддинг.") from error


def embedding_text(chunk: storage.SearchChunk) -> str:
    # Cap the input while preserving lines throughout the chunk, even after a very long line.
    return chunk.path[:300] + "\n" + "\n".join(line[:160] for line in chunk.text.split("\n"))


CacheKey = tuple[Path, str, str, EmbeddingModel, str]
_cached: tuple[CacheKey, list[storage.SearchChunk], list[array]] | None = None
_search_lock = Lock()


def semantic_search(
    database: Path, repository: str, sha: str, query: str, *, limit: int = storage.SEARCH_LIMIT,
) -> list[storage.SearchChunk]:
    global _cached

    if not _search_lock.acquire(blocking=False):
        raise EmbeddingUnavailable("Семантический поиск занят. Повторите запрос.")
    try:
        deadline = monotonic() + SEARCH_TIMEOUT
        chunks = storage.all_search_chunks(database, repository, sha)
        if not chunks or not query.strip():
            return []
        model = EmbeddingModel.configured()
        digest = model.digest(deadline)
        key = (database.resolve(), repository, sha, model, digest)
        query_vector, = model.embed([query], deadline)
        if _cached is not None and _cached[0] == key and _cached[1] == chunks:
            vectors = _cached[2]
        else:
            _cached = None
            if len(chunks) * len(query_vector) * query_vector.itemsize > VECTOR_CACHE_BYTES:
                raise EmbeddingUnavailable("Снимок слишком большой для семантического поиска.")
            vectors = []
            for start in range(0, len(chunks), BATCH_SIZE):
                texts = [embedding_text(chunk) for chunk in chunks[start:start + BATCH_SIZE]]
                batch = model.embed(texts, deadline)
                if any(len(vector) != len(query_vector) for vector in batch):
                    raise EmbeddingUnavailable("Размерность эмбеддингов Ollama изменилась. Повторите запрос.")
                vectors.extend(batch)

        if model.digest(deadline) != digest or any(len(vector) != len(query_vector) for vector in vectors):
            _cached = None
            raise EmbeddingUnavailable("Модель эмбеддингов изменилась. Повторите запрос.")
        _cached = (key, chunks, vectors)
        similarities = (
            (math.sumprod(query_vector, vector), chunk) for chunk, vector in zip(chunks, vectors, strict=True)
        )
        ranked = heapq.nlargest(limit, (item for item in similarities if item[0] > 0), key=lambda item: item[0])
        storage.check_snapshot(database, repository, sha)
        return [chunk for _, chunk in ranked]
    finally:
        _search_lock.release()
