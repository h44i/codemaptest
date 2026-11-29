import ast
from collections.abc import Iterable, Iterator


CHUNK_LINES = 36
CHUNK_STRIDE = 24
DEFINITIONS = (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)


def physical_lines(source: str) -> list[str]:
    normalized = source.replace("\r\n", "\n").replace("\r", "\n")
    return normalized.removesuffix("\n").split("\n") if normalized else []


def _regions(
    lines: list[str], body: list[ast.stmt], first: int, last: int,
) -> Iterator[tuple[int, int]]:
    for node in body:
        if not isinstance(node, DEFINITIONS):
            continue
        start = node.lineno
        if node.decorator_list:
            start = node.decorator_list[0].lineno
            # A parenthesized decorator can start above the AST expression.
            while start > first and not lines[start - 1][node.col_offset:].startswith("@"):
                start -= 1
        end = node.end_lineno or node.lineno
        if first < start:
            yield first, start - 1
        if isinstance(node, ast.ClassDef) and end - start + 1 > CHUNK_LINES:
            yield from _regions(lines, node.body, start, end)
        else:
            yield start, end
        first = end + 1
    if first <= last:
        yield first, last


def source_chunks(path: str, source: str) -> Iterator[tuple[int, int, str]]:
    lines = physical_lines(source)
    regions: Iterable[tuple[int, int]] = [(1, len(lines))]
    # Keep short modules together so the chunk includes their imports and lookups.
    if len(lines) > CHUNK_LINES and path.lower().endswith(".py"):
        try:
            tree = ast.parse(source)
        except (SyntaxError, RecursionError):
            pass
        else:
            regions = _regions(lines, tree.body, 1, len(lines))

    for first, last in regions:
        for start in range(first, last + 1, CHUNK_STRIDE):
            end = min(start + CHUNK_LINES - 1, last)
            text = "\n".join(lines[start - 1:end])
            if text.strip():
                yield start, end, text
            if end == last:
                break
