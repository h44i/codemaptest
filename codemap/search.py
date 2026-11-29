from pathlib import Path
from typing import Literal

from codemap import qa, storage
from codemap.semantic import EmbeddingUnavailable as EmbeddingUnavailable
from codemap.semantic import semantic_search


SearchMode = Literal["text", "semantic"]


def find(
    database: Path, repository: str, sha: str, query: str, *, mode: SearchMode = "text",
) -> list[storage.SearchChunk]:
    if mode == "semantic":
        return semantic_search(database, repository, sha, query)
    return storage.search_snapshot(database, repository, sha, qa.search_query(query))
