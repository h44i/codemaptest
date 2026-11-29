import argparse
import json
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch
from urllib.parse import unquote_to_bytes, urlsplit

from fastapi.testclient import TestClient

from codemap import repository, search, storage
from codemap.app import create_app


DATASET = Path(__file__).with_name("qa_cases.json")
CODEMAP_CHECKOUT = Path(__file__).resolve().parents[1]
MODES = ("text", "semantic", "hybrid", "graph")


def valid_source(source: dict, identity: dict[str, str], files: dict[str, list[str]]) -> bool:
    path, start, end = source["path"], source["start_line"], source["end_line"]
    link = urlsplit(source["github_url"])
    prefix = f"/{identity['repository']}/blob/{identity['sha']}/"
    fragment = f"L{start}" if start == end else f"L{start}-L{end}"
    return (
        link.scheme == "https" and link.netloc == "github.com" and link.path.startswith(prefix)
        and unquote_to_bytes(link.path.removeprefix(prefix)) == path.encode("utf-8")
        and not link.query and link.fragment == fragment and 1 <= start <= end <= len(files.get(path, []))
    )


def matching_references(
    ranges: list[list], candidates: Sequence[storage.SearchChunk | storage.SourceRange],
) -> list[list]:
    return [
        [path, start, end] for path, start, end in ranges
        if any(hit.path == path and hit.start_line <= start <= end <= hit.end_line for hit in candidates)
    ]


def evaluate_case(
    client: TestClient, identity: dict[str, str], files: dict[str, list[str]], case: dict, mode: search.SearchMode,
) -> dict:
    retrieved = []
    retrieve_sources = search.retrieve

    def observe_retrieval(*args, **kwargs):
        result = retrieve_sources(*args, **kwargs)
        retrieved.append(result)
        return result

    started = perf_counter()
    with patch.object(search, "retrieve", observe_retrieval):
        response = client.post("/question", json={**identity, "question": case["question"], "retrieval_mode": mode})
    result = {"id": case["id"], "mode": mode, "elapsed_ms": round((perf_counter() - started) * 1000, 2)}
    if response.status_code != 200 or len(retrieved) != 1:
        return {**result, "http_status": response.status_code, "retrieval_calls": len(retrieved), "status": "error"}

    answer = response.json()
    checked_sources = []
    cited_ranges = []
    for source in answer["sources"]:
        is_valid = valid_source(source, identity, files)
        checked_sources.append({"github_url": source["github_url"], "valid": is_valid})
        if is_valid:
            cited_ranges.append(storage.SourceRange(source["path"], source["start_line"], source["end_line"]))

    return {
        **result,
        "status": "fallback" if retrieved[0].fallback or retrieved[0].mode_used != mode else "ok",
        "mode_used": retrieved[0].mode_used,
        "answer": answer["answer"],
        "answer_criteria": case["answer_criteria"],
        "sources": checked_sources,
        "reference_ranges_retrieved": matching_references(case["ranges"], retrieved[0].hits),
        "reference_ranges_cited": matching_references(case["ranges"], cited_ranges),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Compare sourced CodeMap answers on pinned local Git snapshots.")
    parser.add_argument("--mode", choices=(*MODES, "both"), default="both")
    parser.add_argument("--checkout", action="append", default=[], metavar="OWNER/REPO=PATH")
    parser.add_argument("--case", action="append", default=[], help="evaluate a given case id, may be repeated")
    args = parser.parse_args()
    checkouts = {"xxkliff/codemap": CODEMAP_CHECKOUT}
    for assignment in args.checkout:
        name, separator, path = assignment.partition("=")
        if not (name and separator and path):
            parser.error("--checkout takes OWNER/REPO=PATH")
        checkouts[name] = Path(path).resolve()

    snapshots = json.loads(DATASET.read_text(encoding="utf-8"))["snapshots"]
    known_cases = {case["id"] for snapshot in snapshots for case in snapshot["cases"]}
    if unknown := set(args.case) - known_cases:
        parser.error(f"Unknown case ids: {', '.join(sorted(unknown))}")
    for snapshot in snapshots:
        snapshot["cases"] = [case for case in snapshot["cases"] if not args.case or case["id"] in args.case]
        if snapshot["cases"] and snapshot["repository"] not in checkouts:
            parser.error(f"Provide --checkout {snapshot['repository']}=PATH with local Git object {snapshot['sha']}.")

    modes = ("text", "semantic") if args.mode == "both" else (args.mode,)
    results = []
    with TemporaryDirectory(prefix="codemap-qa-eval-") as temporary:
        database = Path(temporary) / "qa.sqlite3"
        with TestClient(create_app(database)) as client:
            for snapshot in snapshots:
                cases = snapshot["cases"]
                if not cases:
                    continue
                name, sha = snapshot["repository"], snapshot["sha"]
                try:
                    files = repository.read_sources(checkouts[name], sha)
                except (subprocess.CalledProcessError, FileNotFoundError, repository.ImportFailure):
                    parser.error(f"Local checkout for {name} must contain supported sources at {sha}.")
                physical = {file.path: storage.physical_lines(file.text) for file in files}
                for case in cases:
                    for path, start, end in case["ranges"]:
                        if not 1 <= start <= end <= len(physical.get(path, [])):
                            parser.error(f"Reference range outside {sha}:{path} in {case['id']}.")
                storage.save_snapshot(database, name, sha, files)
                identity = {"repository": name, "sha": sha}
                for case in cases:
                    for mode in modes:
                        print(f"{case['id']} ({mode})", file=sys.stderr, flush=True)
                        result = evaluate_case(client, identity, physical, case, mode)
                        results.append({**identity, **result})

    print(json.dumps(results, ensure_ascii=False, indent=2))
    return int(any(result["status"] != "ok" or any(not source["valid"] for source in result["sources"])
                   for result in results))


if __name__ == "__main__":
    raise SystemExit(main())
