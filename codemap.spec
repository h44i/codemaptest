# PyInstaller: портативная сборка CodeMap в одну папку (CodeMap.exe + библиотеки).
# Сборка: pyinstaller codemap.spec --noconfirm --clean
from PyInstaller.utils.hooks import collect_submodules

hidden_imports = collect_submodules("uvicorn") + ["multipart", "python_multipart"]

analysis = Analysis(
    ["run_codemap.py"],
    pathex=["."],
    datas=[
        ("codemap/static", "codemap/static"),
        ("codemap/templates", "codemap/templates"),
    ],
    hiddenimports=hidden_imports,
    excludes=["tkinter"],
)
archive = PYZ(analysis.pure)
executable = EXE(
    archive,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="CodeMap",
    console=True,
    upx=False,
)
collected = COLLECT(
    executable,
    analysis.binaries,
    analysis.datas,
    name="CodeMap",
    upx=False,
)
