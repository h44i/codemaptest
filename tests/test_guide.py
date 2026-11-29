import unittest

from codemap.dependencies import ImportEdge, import_edges
from codemap.guide import Guide, GuideItem, build_guide
from codemap.repository import SourceFile
from codemap.storage import physical_lines


class GuideTest(unittest.TestCase):
    def test_entry_points_are_inferred_from_python_sources(self):
        files = [
            SourceFile("lib/__main__.py", "from .cli import cli\ncli()\n"),
            SourceFile("launcher.py", "import lib\n\nif '__main__' == __name__:\n    lib.run()\n"),
            SourceFile("website.py", "from fastapi import FastAPI as WebApp\n\nsite: WebApp = WebApp()\n"),
            SourceFile("commands.py", "import click as api\n\n@api.command()\ndef sync():\n    pass\n"),
            SourceFile("app.py", "def create_app():\n    return object()\n"),
            SourceFile("tests/__main__.py", "print('run tests')\n"),
            SourceFile("helper.py", "def main():\n    if __name__ == '__main__':\n        pass\n"),
            SourceFile("false_positive.py", "FastAPI = object\napp = FastAPI()\n"),
            SourceFile("notes.py", "note = \"if __name__ == '__main__'\"\n"),
        ]

        guide = build_guide(files, import_edges(files))

        self.assertEqual(guide.entry_points, [
            GuideItem("lib/__main__.py", 2, 2, None),
            GuideItem("launcher.py", 3, 4, None),
            GuideItem("commands.py", 3, 5, None),
            GuideItem("website.py", 3, 3, None),
            GuideItem("app.py", 1, 2, None),
            GuideItem("tests/__main__.py", 1, 1, None),
        ])

    def test_reading_order_follows_outgoing_imports_and_handles_cycles(self):
        files = [
            SourceFile("entry.py", "import branch\n\nif __name__ == '__main__':\n    branch.run()\n"),
            SourceFile("branch.py", "import shared\n"),
            SourceFile("shared.py", "import branch\n"),
            SourceFile("reverse.py", "import entry\nimport branch\n"),
            SourceFile("tests/__main__.py", "import shared\n"),
        ]
        edges = import_edges(files)
        edges.extend([
            ImportEdge("entry.py", "branch.py", [1]),
            ImportEdge("branch.py", "branch.py", [1]),
            ImportEdge("branch.py", "not_in_snapshot.py", [5]),
        ])

        guide = build_guide(files, edges)

        self.assertEqual(guide, build_guide(list(reversed(files)), list(reversed(edges))))
        self.assertEqual([item.path for item in guide.reading_order], [
            "entry.py", "branch.py", "shared.py", "reverse.py", "tests/__main__.py",
        ])
        self.assertEqual([item.path for item in guide.central_modules], ["branch.py", "shared.py", "entry.py"])
        self.assertEqual(guide.reading_order[0], guide.entry_points[0])

    def test_disconnected_importers_start_the_route_without_an_entry_point(self):
        files = [SourceFile(path, text) for path, text in {
            "a.py": "import z\n",
            "b.py": "import z\n",
            "z.py": "value = 1\n",
        }.items()]

        guide = build_guide(files, import_edges(files))

        self.assertEqual(guide.entry_points, [])
        self.assertEqual([item.path for item in guide.reading_order], ["a.py", "z.py", "b.py"])
        self.assertEqual([item.path for item in guide.central_modules], ["z.py"])

    def test_source_ranges_match_physical_lines_with_parenthesized_decorators(self):
        files = [
            SourceFile("cli.py", (
                "# command\r\n@(\r\n    decorate\r\n)\r\n"
                "def main():\r\n    \"\"\"Run the command.\r\n\r\n    Details.\r\n    \"\"\"\r\n    pass\r\n"
            )),
            SourceFile("module.py", '"""Read the first line.\rAdditional details.\r"""\r'),
            SourceFile("broken.py", "# invalid syntax\r\ndef incomplete(\r\n"),
            SourceFile("empty.py", ""),
            SourceFile("README.md", "# Documentation\n"),
        ]

        guide = build_guide(files, [])

        entry = GuideItem("cli.py", 2, 10, "Run the command.")
        self.assertEqual(guide.entry_points, [entry])
        self.assertEqual(guide.reading_order, [
            entry, GuideItem("broken.py", 1, 2, None), GuideItem("module.py", 1, 3, "Read the first line."),
        ])
        by_path = {file.path: physical_lines(file.text) for file in files}
        for item in guide.reading_order:
            self.assertLessEqual(1, item.start_line)
            self.assertLessEqual(item.start_line, item.end_line)
            self.assertLessEqual(item.end_line, len(by_path[item.path]))
        self.assertEqual(by_path[entry.path][entry.start_line - 1], "@(")
        self.assertEqual(by_path[entry.path][entry.end_line - 1], "    pass")

    def test_empty_sources_and_output_lengths(self):
        self.assertEqual(build_guide([SourceFile("__main__.py", "")], []), Guide([], [], []))
        files = [SourceFile(f"part{index:02d}/__main__.py", "value = 1\n") for index in range(20)]
        edges = [ImportEdge(source.path, target.path, [1]) for source, target in zip(files, files[1:])]

        guide = build_guide(files, edges)

        self.assertEqual(len(guide.entry_points), 8)
        self.assertEqual(len(guide.central_modules), 8)
        self.assertEqual(len(guide.reading_order), 12)
        self.assertEqual(len({item.path for item in guide.reading_order}), len(guide.reading_order))
