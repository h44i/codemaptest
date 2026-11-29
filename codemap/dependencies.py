import ast
from collections import defaultdict
from dataclasses import dataclass
from pathlib import PurePosixPath

from codemap.repository import SourceFile


type ModuleName = tuple[str, ...]
type ModuleIndex = dict[ModuleName, str]


@dataclass(frozen=True)
class ImportEdge:
    source: str
    target: str
    lines: list[int]


def pagerank(outgoing: dict[str, set[str]]) -> dict[str, float]:
    if not outgoing:
        return {}
    paths = sorted(outgoing)
    count = len(paths)
    damping = 0.85
    targets = {path: sorted(outgoing[path]) for path in paths}
    sinks = [path for path in paths if not targets[path]]
    rank = dict.fromkeys(paths, 1 / count)
    for _ in range(50):
        base = (1 - damping + damping * sum(rank[path] for path in sinks)) / count
        updated = dict.fromkeys(paths, base)
        for path in paths:
            if targets[path]:
                share = damping * rank[path] / len(targets[path])
                for target in targets[path]:
                    updated[target] += share
        change = sum(abs(updated[path] - rank[path]) for path in paths)
        rank = updated
        if change < 1e-8:
            break
    return rank


def module_index(paths: list[str], prefix: str = "") -> ModuleIndex:
    modules: ModuleIndex = {}
    for path in paths:
        if not path.startswith(prefix):
            continue
        relative = PurePosixPath(path.removeprefix(prefix))
        if relative.suffix != ".py":
            continue
        package = relative.name == "__init__.py"
        name = relative.parts[:-1] if package else relative.with_suffix("").parts
        if name and all(part.isidentifier() for part in name):
            if package or name not in modules:
                modules[name] = path

    # A module file with the same name as a namespace directory hides that directory.
    return {
        name: path
        for name, path in modules.items()
        if all(prefix not in modules or modules[prefix].endswith("/__init__.py")
               for prefix in (name[:length] for length in range(1, len(name))))
    }


def from_target(modules: ModuleIndex, base: ModuleName, name: str) -> str | None:
    parent = modules.get(base)
    if name != "*" and (parent is None or parent.endswith("/__init__.py")):
        return modules.get((*base, name), parent)
    return parent


def import_edges(files: list[SourceFile]) -> list[ImportEdge]:
    paths = [file.path for file in files]
    root_modules = module_index(paths)
    src_modules = {} if "src/__init__.py" in paths else module_index(paths, "src/")
    absolute_indexes = (root_modules, src_modules)
    edges: dict[tuple[str, str], set[int]] = defaultdict(set)

    for file in files:
        try:
            tree = ast.parse(file.text)
        except (SyntaxError, RecursionError):
            continue
        in_src = bool(src_modules) and file.path.startswith("src/")
        relative_path = file.path.removeprefix("src/") if in_src else file.path
        package = PurePosixPath(relative_path).parts[:-1]
        for statement in ast.walk(tree):
            if isinstance(statement, ast.Import):
                matches = (
                    {index.get(tuple(alias.name.split("."))) for index in absolute_indexes}
                    for alias in statement.names
                )
            elif isinstance(statement, ast.ImportFrom):
                base = tuple(statement.module.split(".")) if statement.module else ()
                indexes = absolute_indexes
                if statement.level:
                    if statement.level > len(package) or not all(part.isidentifier() for part in package):
                        continue
                    base = (*package[:len(package) - statement.level + 1], *base)
                    indexes = (src_modules if in_src else root_modules,)
                matches = (
                    {from_target(index, base, alias.name) for index in indexes}
                    for alias in statement.names
                )
            else:
                continue

            for candidates in matches:
                candidates.discard(None)
                if len(candidates) == 1:
                    target = candidates.pop()
                    if target != file.path:
                        edges[file.path, target].add(statement.lineno)

    return [ImportEdge(source, target, sorted(lines)) for (source, target), lines in sorted(edges.items())]
