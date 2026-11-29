import argparse
import json
import math
import subprocess
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory
from time import perf_counter

from codemap import repository, search, storage


DATASET = Path(__file__).with_name("search_cases.json")
CUTOFFS = (1, 5, 8)
MODES = ("text", "semantic", "hybrid", "graph")


def covers(chunk: storage.SearchChunk, target: storage.SourceRange) -> bool:
    return chunk.path == target.path and chunk.start_line <= target.start_line <= target.end_line <= chunk.end_line


def p95_ms(latencies: list[float]) -> float | None:
    return round(sorted(latencies)[math.ceil(0.95 * len(latencies)) - 1], 2) if latencies else None


def evaluate(database: Path, name: str, sha: str, cases: list[dict], mode: search.SearchMode) -> dict:
    latencies = []
    recalls = {cutoff: [] for cutoff in CUTOFFS}
    reciprocal_ranks = []
    first_ranks = {}
    for case in cases:
        started = perf_counter()
        try:
            hits = search.find(database, name, sha, case["query"], mode=mode)
        except search.EmbeddingUnavailable as error:
            return {"status": "unavailable", "reason": str(error), "completed_queries": len(latencies)}
        latencies.append((perf_counter() - started) * 1000)

        targets = [storage.SourceRange(*target) for target in case["ranges"]]
        ranks = [next((rank for rank, hit in enumerate(hits[:8], 1) if covers(hit, target)), None)
                 for target in targets]
        first = min((rank for rank in ranks if rank is not None), default=None)
        first_ranks[case["id"]] = first
        reciprocal_ranks.append(1 / first if first is not None else 0)
        for cutoff in CUTOFFS:
            recalls[cutoff].append(sum(rank is not None and rank <= cutoff for rank in ranks) / len(targets))

    return {
        "status": "ok",
        **{f"recall@{cutoff}": round(mean(recalls[cutoff]), 4) for cutoff in CUTOFFS},
        "mrr@8": round(mean(reciprocal_ranks), 4),
        "p95_ms": p95_ms(latencies),
        "warm_p95_ms": p95_ms(latencies[1:]),
        "first_query_ms": round(latencies[0], 2),
        "first_relevant_rank_by_case": first_ranks,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate CodeMap retrieval against a pinned local Git snapshot.")
    parser.add_argument("--mode", choices=(*MODES, "both", "all"), default="both")
    args = parser.parse_args()
    dataset = json.loads(DATASET.read_text(encoding="utf-8"))
    name, sha, cases = dataset["repository"], dataset["sha"], dataset["cases"]
    checkout = Path(__file__).resolve().parents[1]
    try:
        sources = repository.read_sources(checkout, sha)
    except subprocess.CalledProcessError:
        parser.error(f"Git object {sha} is required locally. Use a CodeMap checkout that contains that commit.")

    with TemporaryDirectory(prefix="codemap-search-eval-") as temporary:
        modes = {"all": MODES, "both": MODES[:2]}.get(args.mode, (args.mode,))
        results = {}
        for mode in modes:
            # Measure the first vector index build for each mode independently.
            database = Path(temporary) / f"{mode}.sqlite3"
            storage.initialize(database)
            storage.save_snapshot(database, name, sha, sources)
            chunks = storage.all_search_chunks(database, name, sha)
            for case in cases:
                for raw_target in case["ranges"]:
                    target = storage.SourceRange(*raw_target)
                    if not any(covers(chunk, target) for chunk in chunks):
                        parser.error(f"Unreachable expected range in {case['id']}: {target}")
            results[mode] = evaluate(database, name, sha, cases, mode)

    print(json.dumps({
        "repository": name,
        "sha": sha,
        "files": len(sources),
        "chunks": len(chunks),
        "queries": len(cases),
        "results": results,
    }, indent=2))
    return int(args.mode in MODES and results[args.mode]["status"] != "ok")


if __name__ == "__main__":
    raise SystemExit(main())
