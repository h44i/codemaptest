"""ИИ-разбор графа импортов: названия файлов, роли по смыслу, группы и порядок чтения.

Роль файла определяется по его коду, а не по месту в графе импортов: файл с ошибками или отчётами
подключают многие, но основой проекта он от этого не становится.
"""
import ast
import re
from collections import Counter

from pydantic import BaseModel

from codemap import dependencies, qa
from codemap.repository import SourceFile

# Модель получает не больше стольких файлов (самые подключаемые); остальные попадают в общую группу.
AI_FILE_LIMIT = 150
TESTS_GROUP = "Тесты"
OTHER_GROUP = "Остальные файлы"
TEST_PATH = re.compile(r"(^|/)tests?/|(^|/)(test_[^/]*|[^/]*_test|conftest)\.py$")


class FileRole(BaseModel):
    path: str
    name: str
    role: str


class FileGroup(BaseModel):
    name: str
    description: str
    paths: list[str]


class GraphOverview(BaseModel):
    files: list[FileRole]
    groups: list[FileGroup]
    reading_order: list[str]


def is_test(path: str) -> bool:
    return bool(TEST_PATH.search(path))


def module_doc(file: SourceFile) -> str:
    try:
        doc = ast.get_docstring(ast.parse(file.text)) or ""
    except (SyntaxError, RecursionError, ValueError):
        return ""
    return doc.strip().split("\n")[0][:120]


def build_overview(files: list[SourceFile], edges: list[dependencies.ImportEdge]) -> GraphOverview:
    code = [file for file in files if not is_test(file.path)]
    tests = [file.path for file in files if is_test(file.path)]
    imported_by = Counter(edge.target for edge in edges)
    imports: dict[str, list[str]] = {file.path: [] for file in files}
    for edge in edges:
        imports.setdefault(edge.source, []).append(edge.target)

    # Too large a project: the model sees the most used files, the rest are grouped without its help.
    chosen = sorted(sorted(code, key=lambda file: (-imported_by[file.path], file.path))[:AI_FILE_LIMIT],
                    key=lambda file: file.path)
    index = {file.path: number for number, file in enumerate(chosen)}
    described = [
        {
            "i": index[file.path], "path": file.path, "doc": module_doc(file),
            "symbols": [symbol.name for symbol in dependencies.top_level_symbols(file)[:6]],
            "imports": len(set(imports[file.path])), "imported_by": imported_by[file.path],
            "links": sorted({index[target] for target in imports[file.path] if target in index}),
        }
        for file in chosen
    ]
    result = qa.explain_graph(described) if described else None

    roles: list[FileRole] = []
    groups: list[FileGroup] = []
    placed: set[str] = set()
    if result is not None:
        named: set[str] = set()
        for item in result.files:
            if item.i >= len(chosen) or chosen[item.i].path in named:
                continue  # a number the model invented, or a second answer for the same file
            named.add(chosen[item.i].path)
            roles.append(FileRole(path=chosen[item.i].path, name=item.name, role=item.role))
        for group in result.groups:
            members = [chosen[number].path for number in dict.fromkeys(group.files)
                       if number < len(chosen) and chosen[number].path not in placed]
            if members:
                placed.update(members)
                groups.append(FileGroup(name=group.name, description=group.description, paths=members))
        if not groups:
            raise qa.InvalidModelResponse
    left = [file.path for file in code if file.path not in placed]
    if left:
        groups.append(FileGroup(name=OTHER_GROUP, description="Файлы, которые ИИ не успел разобрать.", paths=left))
    if tests:
        groups.append(FileGroup(name=TESTS_GROUP, description="Проверяют работу остальных файлов.", paths=tests))

    order = [chosen[number].path for number in dict.fromkeys(result.reading_order) if number < len(chosen)] if result else []
    return GraphOverview(files=roles, groups=groups, reading_order=order)
