"""The upgrade script: a project made before ASTRA 0.1, converted and its results kept.

Real git and ASTRA throughout, since what is under test is what lands in git,
and whether ASTRA's own checker then finds the adopted results unchanged.
`lc` is a stand-in on PATH: the script asks it for one `lc init`, and nothing
else.

Run with `scripts/test-upgrade.sh`, which supplies the astra-tools the
plugin pins.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from collections.abc import Callable, Iterator
from pathlib import Path
from types import ModuleType

import pytest
import yaml

_SCRIPT = Path(__file__).parents[2] / "src/skills/migrate-project/scripts/upgrade.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("lc_upgrade", _SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["lc_upgrade"] = module
    spec.loader.exec_module(module)
    return module


upgrade = _load()
UpgradeError = upgrade.UpgradeError

#: An analysis as lc 0.5 wrote one: lists keyed by `id`, a decision default,
#: an excluded option with its reason apart, and the universe in a file.
_OLD_SPEC = """
# An analysis made before ASTRA 0.1.
version: "0.0.14"
name: Before ASTRA 0.1

inputs:
  - id: catalog
    type: data
    source: data/catalog.txt

decisions:
  method:
    default: alpha
    options:
      alpha: {label: Alpha}
      beta:
        label: Beta
        excluded: true
        excluded_reason: It double-counts.

outputs:
  - id: fit
    type: metric
    format: txt
    inputs: [catalog]
    decisions: [method]
    recipe:
      command: cat {inputs.catalog} > {output} && echo {decisions.method} >> {output}
  - id: count
    type: report
    format: txt
    inputs: [catalog]
    recipe:
      command: wc -l < {inputs.catalog} > {output}

findings:
  fits:
    claim: It fits.
    created_at: "2026-10-25T23:04:00Z"
    notes: As expected.
    evidence:
      - id: ev_fit
        artifact: fit
"""

_UNIVERSE = "id: baseline\ndecisions:\n  method: alpha\n"

#: The line lc 0.5 kept its manifests in git with.
_MANIFEST_LINE = "results/**/.*.manifest.json annex.largefiles=nothing\n"

#: What each old recipe made, and the command the old engine ran for it.
_MADE = {
    "fit": (
        "1\n2\nalpha\n",
        "cat data/catalog.txt > results/baseline/fit.txt && echo alpha >> results/baseline/fit.txt",
        {"method": "alpha"},
    ),
    "count": ("2\n", "wc -l < data/catalog.txt > results/baseline/count.txt", {}),
}

_CURRENT_SPEC = """
spec_version: "0.1.0"
outputs:
  fit:
    type: metric
    format: txt
    recipe:
      command: echo 1 > {output}
"""



def _sha(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode()).hexdigest()


def _git(root: Path, *argv: str) -> str:
    return subprocess.run(
        ["git", *argv], cwd=root, capture_output=True, text=True, check=True
    ).stdout


@pytest.fixture(autouse=True)
def lc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """A stand-in `lc` that answers `lc init --json` as having set nothing up,
    or as $FAKE_LC_INIT says."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake = bin_dir / "lc"
    fake.write_text(
        "#!/bin/sh\n"
        'if [ -n "$FAKE_LC_INIT" ]; then echo "$FAKE_LC_INIT" >&2; exit 1; fi\n'
        'echo \'{"converged": true, "created": [".venv"], "repaired": [], '
        '"unchanged": [], "blocked": [], "warnings": []}\'\n'
    )
    fake.chmod(0o755)
    monkeypatch.setenv("PATH", f"{bin_dir}:{__import__('os').environ['PATH']}")
    for name in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{name}_NAME", "Test")
        monkeypatch.setenv(f"GIT_{name}_EMAIL", "test@example.org")
    yield fake


@pytest.fixture
def analysis(tmp_path: Path) -> Callable[..., Path]:
    """A committed project holding *spec* as its astra.yaml, and *files*."""

    def make(spec: str, files: dict[str, str] | None = None) -> Path:
        root = tmp_path / "project"
        root.mkdir()
        _git(root, "init", "-q", "-b", "main")
        (root / "astra.yaml").write_text(spec)
        (root / ".gitignore").write_text(".lightcone/\n")
        for name, text in (files or {}).items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_text(text)
        _git(root, "add", ".")
        _git(root, "commit", "-q", "-m", "analysis")
        return root

    return make


@pytest.fixture
def old(analysis: Callable[..., Path]) -> Path:
    """A committed lc 0.5 project with both results made, each with its manifest."""
    return _made(analysis(_OLD_SPEC, _OLD_FILES))


#: An lc 0.5 sub-analysis in its own folder, and the spec an agent converts it
#: to by hand; `begin` converts only the top astra.yaml.
_OLD_STAGE = """
version: "0.0.14"
name: Stage
inputs:
  - id: raw
    type: data
    source: raw.txt
outputs:
  - id: trimmed
    type: data
    format: txt
    inputs: [raw]
    recipe:
      command: head -1 {inputs.raw} > {output}
"""

_STAGE = """
spec_version: "0.1.0"
label: Stage
inputs:
  raw: {path: raw.txt}
outputs:
  trimmed:
    type: data
    format: txt
    inputs: [raw]
    recipe:
      command: head -1 {inputs.raw} > {output}
"""


#: The sub-analysis's result as lc 0.5 made it, and the command it ran.
_TRIMMED = ("a\n", "head -1 stage/raw.txt > results/baseline/stage/trimmed.txt", {})


@pytest.fixture
def staged(analysis: Callable[..., Path]) -> Path:
    """`old`, with a sub-analysis in stage/ that has its own result, made with
    the top's as lc 0.5 laid it out: under results/<universe>/stage/."""
    root = analysis(
        _OLD_SPEC + "\nanalyses:\n  stage:\n    path: ./stage\n",
        {
            **_OLD_FILES,
            "stage/astra.yaml": _OLD_STAGE,
            "stage/raw.txt": "a\nb\n",
            "stage/universes/baseline.yaml": "id: baseline\n",
        },
    )
    return _made(root, {"stage.trimmed": _TRIMMED})


_OLD_FILES = {
    "data/catalog.txt": "1\n2\n",
    "universes/baseline.yaml": _UNIVERSE,
    "src/helper.py": "VALUE = 1\n",
    ".gitattributes": _MANIFEST_LINE,
    "myst.yml": "version: 1\nproject:\n  plugins:\n"
    "    - https://github.com/LightconeResearch/MySTRA/releases/latest/download/mystra.mjs\n"
    "site:\n  template: https://github.com/LightconeResearch/astra-article-theme.git\n",
}


def _made(root: Path, more: dict[str, tuple[str, str, dict[str, str]]] | None = None) -> Path:
    """*root* with each result of `_MADE`, and of *more*, made and committed with
    its manifest, as lc 0.5 laid them out: a sub-analysis's (`stage.trimmed`)
    in a folder of its own under the universe's."""
    made_at = _git(root, "rev-parse", "HEAD").strip()
    for output, (text, recipe, decisions) in {**_MADE, **(more or {})}.items():
        folder = root / "results" / "baseline" / Path(*output.split(".")[:-1])
        folder.mkdir(parents=True, exist_ok=True)
        name = output.split(".")[-1]
        (folder / f"{name}.txt").write_text(text)
        (folder / f".{name}.manifest.json").write_text(
            json.dumps(
                {
                    "schema_version": 1,
                    "output_id": output,
                    "universe_id": "baseline",
                    "recipe": recipe,
                    "env_version": "0123abcd",
                    "data_version": _sha(text),
                    "decisions": decisions,
                    "input_versions": {"catalog": _sha("1\n2\n")},
                    "git_sha": made_at,
                    "lc_version": "0.5.0",
                    "started_at": "2026-10-25T23:03:38.838+00:00",
                    "finished_at": "2026-10-25T23:03:41.241+00:00",
                }
            )
        )
    _git(root, "add", "results")
    _git(root, "commit", "-q", "-m", "results")
    return root


def _commit_conversion(root: Path) -> None:
    # Tracked files only, as an agent commits by path.
    _git(root, "add", "-u")
    _git(root, "commit", "-q", "-m", "Upgrade to ASTRA 0.1")

def test_upgrade_keeps_results_ok(old: Path) -> None:
    from astra import api

    begun = upgrade.begin(old)

    assert not begun.current
    assert begun.diagnostics == []
    assert (old / upgrade.MARKER).exists()
    assert not (old / "universes").exists()
    spec = yaml.safe_load((old / "astra.yaml").read_text())
    assert spec["spec_version"] == "0.1.0"
    assert spec["label"] == "Before ASTRA 0.1"
    assert spec["inputs"] == {"catalog": {"path": "data/catalog.txt"}}
    assert spec["decisions"]["method"]["options"]["beta"]["excluded"] == "It double-counts."
    assert spec["universes"] == {"baseline": {"decisions": {"method": "alpha"}}}
    assert spec["findings"]["fits"] == {
        "claim": "It fits.",
        "description": "As expected.",
        "evidence": [{"artifact": "fit"}],
    }
    assert (old / "astra.yaml").read_text().startswith("# An analysis made before ASTRA 0.1.\n")
    assert _MANIFEST_LINE not in (old / ".gitattributes").read_text()
    assert api.validate(old).valid

    _commit_conversion(old)
    upgraded = _git(old, "rev-parse", "HEAD").strip()
    report = upgrade.finalize(old)

    assert set(report.adopted) == {"fit#baseline", "count"}
    assert not (report.refused or report.rebuild or report.unmade)
    assert not (old / upgrade.MARKER).exists()
    assert _git(old, "status", "--porcelain", "--untracked-files=no") == ""
    # An output built once now has one place; it was made per universe.
    assert (old / "results" / "count.txt").read_text() == "2\n"
    assert not list((old / "results").rglob(".*.manifest.json"))
    statuses = api.status(old).statuses
    assert {key: s.state for key, s in statuses.items()} == {
        "fit#baseline": "unchanged",
        "count": "unchanged",
    }
    record = statuses["fit#baseline"].record
    assert record is not None
    assert record.generated_by.commit == upgraded
    assert record.generated_by.runner.version == "0.5.0"
    assert record.generated_by.started == "2026-10-25T23:03:38.838Z"
    message = _git(old, "log", "-1", "--format=%B")
    assert "Adopted: fit#baseline from " in message


def test_finalize_refuses_what_is_not_the_run_until_named(old: Path) -> None:
    from astra import api

    upgrade.begin(old)
    (old / "src" / "helper.py").write_text("VALUE = 2\n")
    _commit_conversion(old)
    head = _git(old, "rev-parse", "HEAD").strip()

    refused = upgrade.finalize(old)

    assert not refused.ok
    assert set(refused.refused) == {"fit#baseline", "count"}
    assert any("src/helper.py" in why for why in refused.refused["fit#baseline"])
    assert _git(old, "rev-parse", "HEAD").strip() == head
    assert not (old / ".astra").exists()
    assert (old / upgrade.MARKER).exists()

    with pytest.raises(UpgradeError, match="names no result"):
        upgrade.finalize(old, rebuild=["nothing#here"])

    done = upgrade.finalize(old, rebuild=["fit#baseline"], rebuild_all=True)

    assert done.ok
    assert set(done.rebuild) == {"fit#baseline", "count"}
    assert not (old / "results" / "baseline" / "fit.txt").exists()
    states = {key: s.state for key, s in api.status(old).statuses.items()}
    assert states == {"fit#baseline": "missing", "count": "missing"}


def test_finalize_needs_the_conversion_committed(old: Path) -> None:
    upgrade.begin(old)

    with pytest.raises(UpgradeError, match="uncommitted"):
        upgrade.finalize(old)
    with pytest.raises(UpgradeError, match="already in progress"):
        upgrade.begin(old)


def test_begin_lists_what_it_cannot_convert(analysis: Callable[..., Path]) -> None:
    spec = _OLD_SPEC.replace("source: data/catalog.txt", "source: https://example.org/c.txt")
    root = analysis(spec, {"universes/baseline.yaml": _UNIVERSE})

    report = upgrade.begin(root)

    assert any(item.where == "inputs.catalog.source" for item in report.remaining)
    assert report.diagnostics
    # Left exactly as written, for the agent to convert.
    spec = yaml.safe_load((root / "astra.yaml").read_text())
    assert spec["inputs"]["catalog"]["source"] == "https://example.org/c.txt"


def test_an_analysis_of_astra_0_1_is_left_alone(analysis: Callable[..., Path]) -> None:
    root = analysis(_CURRENT_SPEC)
    before = (root / "astra.yaml").read_text()

    assert upgrade.begin(root).current
    assert upgrade.finalize(root).current
    assert (root / "astra.yaml").read_text() == before
    assert not (root / upgrade.MARKER).exists()


def test_a_script_renamed_to_prose_is_still_code_that_changed(old: Path) -> None:
    upgrade.begin(old)
    _git(old, "mv", "src/helper.py", "NOTES.md")
    _commit_conversion(old)

    report = upgrade.finalize(old)

    assert any("src/helper.py" in why for why in report.refused["fit#baseline"])


def test_finalize_removes_only_what_the_old_engine_left(old: Path) -> None:
    upgrade.begin(old)
    (old / "results" / "notes.txt").write_text("kept by hand\n")
    _git(old, "add", "results/notes.txt")
    _commit_conversion(old)

    upgrade.finalize(old)

    assert (old / "results" / "notes.txt").read_text() == "kept by hand\n"
    assert "results/notes.txt" in _git(old, "ls-files", "results")


def test_finalize_refuses_once_records_exist(old: Path) -> None:
    upgrade.begin(old)
    _commit_conversion(old)
    upgrade.finalize(old)
    # As if the marker had outlived a finalize that committed.
    (old / upgrade.MARKER).parent.mkdir(exist_ok=True)
    (old / upgrade.MARKER).write_text(json.dumps({"base": "0" * 40}))

    with pytest.raises(UpgradeError, match="records already exist"):
        upgrade.finalize(old)


def test_a_failed_finalize_changes_nothing(
    old: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from astra import api

    upgrade.begin(old)
    _commit_conversion(old)
    head = _git(old, "rev-parse", "HEAD").strip()

    def fail(*args: object, **kwargs: object) -> None:
        raise OSError("disk full")

    with monkeypatch.context() as patched:
        patched.setattr(api, "write_records", fail)
        with pytest.raises(UpgradeError, match="changed nothing: disk full"):
            upgrade.finalize(old)

    assert _git(old, "rev-parse", "HEAD").strip() == head
    assert _git(old, "status", "--porcelain", "--untracked-files=no") == ""
    assert (old / "results" / "baseline" / "count.txt").read_text() == "2\n"
    assert (old / upgrade.MARKER).exists()
    assert set(upgrade.finalize(old).adopted) == {"fit#baseline", "count"}


def test_begin_writes_through_no_link(old: Path, tmp_path: Path) -> None:
    outside = tmp_path / "outside.md"
    outside.write_text("# not the project's\n")
    (old / "NOTES.md").symlink_to(outside)
    _git(old, "add", "NOTES.md")
    _git(old, "commit", "-q", "-m", "link")

    with pytest.raises(UpgradeError, match="symbolic links.*NOTES.md"):
        upgrade.begin(old)

    assert not (old / upgrade.MARKER).exists()
    assert outside.read_text() == "# not the project's\n"


def test_two_universes_of_one_id_are_refused(old: Path) -> None:
    (old / "universes" / "again.yaml").write_text(_UNIVERSE)
    _git(old, "add", "universes/again.yaml")
    _git(old, "commit", "-q", "-m", "dup")

    with pytest.raises(UpgradeError, match="universe `baseline`"):
        upgrade.begin(old)


def test_a_failed_lc_init_is_left_for_the_agent(
    old: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("FAKE_LC_INIT", "uv lock failed")

    report = upgrade.begin(old)

    assert any(
        item.where == "lc init" and "uv lock failed" in item.what for item in report.remaining
    )
    assert (old / upgrade.MARKER).exists()
    with pytest.raises(UpgradeError, match="already in progress"):
        upgrade.begin(old)


def test_begin_pins_the_report_to_releases_for_astra_0_1(old: Path) -> None:
    upgrade.begin(old)

    myst = (old / "myst.yml").read_text()
    assert upgrade._MYSTRA in myst
    assert f"template: {upgrade._THEME}" in myst


def test_the_command_line_runs_both_steps(old: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(old)

    assert upgrade.main(["begin", "--json"]) == 0
    _commit_conversion(old)
    (old / "src" / "helper.py").write_text("VALUE = 2\n")
    _git(old, "commit", "-qam", "edit")
    assert upgrade.main(["finalize"]) == 1
    assert upgrade.main(["finalize", "--rebuild-unadopted"]) == 0
    assert upgrade.main(["abort"]) == 2


def test_a_sub_analysis_converted_by_hand_is_not_code(staged: Path) -> None:
    upgrade.begin(staged)
    # As the agent converts it: its spec, and no universes of its own.
    (staged / "stage" / "astra.yaml").write_text(_STAGE)
    _git(staged, "rm", "-r", "-q", "stage/universes")
    _commit_conversion(staged)

    report = upgrade.finalize(staged, rebuild=["stage.trimmed"])

    assert report.refused == {}
    assert set(report.adopted) == {"fit#baseline", "count"}


def test_a_sub_analysis_keeps_its_other_files_as_code(staged: Path) -> None:
    upgrade.begin(staged)
    (staged / "stage" / "astra.yaml").write_text(_STAGE)
    _git(staged, "rm", "-r", "-q", "stage/universes")
    (staged / "stage" / "raw.txt").write_text("c\n")
    _commit_conversion(staged)

    report = upgrade.finalize(staged, rebuild=["stage.trimmed"])

    assert any("stage/raw.txt" in why for why in report.refused["fit#baseline"])


def test_sub_analyses_are_found_by_path_at_any_depth(analysis: Callable[..., Path]) -> None:
    root = analysis(
        _OLD_SPEC
        + "\nanalyses:\n  stage:\n    path: ./stage\n"
        + "  inline:\n    outputs: []\n  away:\n    path: ../elsewhere\n",
        {
            "stage/astra.yaml": _OLD_STAGE + "\nanalyses:\n  inner:\n    path: inner\n",
            "stage/inner/astra.yaml": _OLD_STAGE,
        },
    )
    head = _git(root, "rev-parse", "HEAD").strip()

    assert upgrade._sub_analyses(root, head) == {"stage": "stage", "stage.inner": "stage/inner"}


def test_begin_lists_each_sub_analysis_left_to_convert(staged: Path) -> None:
    report = upgrade.begin(staged)

    left = {item.where: item.what for item in report.remaining}
    assert "stage/astra.yaml" in left
    assert "before ASTRA 0.1" in left["stage/astra.yaml"]
    # Its folder is already ASTRA 0.1's layout: nothing to move.
    assert "analyses" not in left


def test_begin_says_first_which_results_cannot_be_kept(staged: Path) -> None:
    report = upgrade.begin(staged)

    first = report.remaining[0]
    assert first.where == "results"
    assert "1 of the 3 results" in first.what
    assert "stage: 1" in first.what


def test_begin_still_lists_an_analysis_written_inline(analysis: Callable[..., Path]) -> None:
    root = analysis(
        _OLD_SPEC + "\nanalyses:\n  inline:\n    outputs: []\n",
        {"universes/baseline.yaml": _UNIVERSE},
    )

    report = upgrade.begin(root)

    assert any(item.where == "analyses" for item in report.remaining)
    assert not any(item.where == "results" for item in report.remaining)


def test_an_inline_analysis_moved_to_a_folder_is_not_code(analysis: Callable[..., Path]) -> None:
    root = _made(analysis(_OLD_SPEC + "\nanalyses:\n  side:\n    outputs: []\n", _OLD_FILES))
    upgrade.begin(root)
    # As begin's item says: a folder with its own astra.yaml, declared by path.
    spec = yaml.safe_load((root / "astra.yaml").read_text())
    spec["analyses"] = {"side": {"path": "side"}}
    (root / "astra.yaml").write_text(yaml.safe_dump(spec))
    (root / "side").mkdir()
    (root / "side" / "astra.yaml").write_text('spec_version: "0.1.0"\n')
    _git(root, "add", "side/astra.yaml")
    _commit_conversion(root)

    report = upgrade.finalize(root)

    assert report.refused == {}
    assert set(report.adopted) == {"fit#baseline", "count"}


def test_begin_lists_a_sub_analysis_whose_spec_names_no_version(
    analysis: Callable[..., Path],
) -> None:
    root = analysis(
        _OLD_SPEC + "\nanalyses:\n  stage:\n    path: stage\n",
        {"stage/astra.yaml": _OLD_STAGE.replace('version: "0.0.14"\n', "")},
    )

    report = upgrade.begin(root)

    assert any(item.where == "stage/astra.yaml" for item in report.remaining)


def test_begin_lists_an_analysis_declared_outside_the_project(
    analysis: Callable[..., Path],
) -> None:
    root = analysis(_OLD_SPEC + "\nanalyses:\n  away:\n    path: ../elsewhere\n")

    report = upgrade.begin(root)

    assert any(item.where == "analyses" and "`away`" in item.what for item in report.remaining)


def test_begin_leaves_analyses_of_no_shape_to_the_validator(
    analysis: Callable[..., Path],
) -> None:
    root = analysis(_OLD_SPEC + "\nanalyses: true\n")

    report = upgrade.begin(root)

    assert report.diagnostics


def test_begin_counts_a_nested_sub_analysis_with_its_parent(
    analysis: Callable[..., Path],
) -> None:
    root = _made(
        analysis(_OLD_SPEC, _OLD_FILES),
        {
            "stage.trimmed": _TRIMMED,
            "stage.inner.deep": ("b\n", "echo b > results/baseline/stage/inner/deep.txt", {}),
        },
    )

    report = upgrade.begin(root)

    assert "2 of the 4 results" in report.remaining[0].what
    assert "stage: 2" in report.remaining[0].what


def test_finalize_leaves_a_sub_analysis_s_old_files(staged: Path) -> None:
    from astra import api

    upgrade.begin(staged)
    (staged / "stage" / "astra.yaml").write_text(_STAGE)
    _git(staged, "rm", "-r", "-q", "stage/universes")
    _commit_conversion(staged)

    upgrade.finalize(staged, rebuild=["stage.trimmed"])

    assert _git(staged, "ls-files", "results/baseline/stage").split() == [
        "results/baseline/stage/.trimmed.manifest.json",
        "results/baseline/stage/trimmed.txt",
    ]
    assert api.status(staged).statuses["stage.trimmed"].state == "missing"
