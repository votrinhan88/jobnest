import csv
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEED_SCRIPT = ROOT / "scripts" / "seed_demo.py"
JOBS_SCHEMA = json.loads((ROOT / "schema" / "jobs.json").read_text(encoding="utf-8"))


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def test_seed_demo_writes_schema_valid_rich_fixtures(tmp_path: Path):
    result = subprocess.run(
        [sys.executable, str(SEED_SCRIPT), str(tmp_path)],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "jobs;" in result.stdout

    demo = tmp_path / "data" / "demo"
    assert demo.is_dir()

    # 1. jobs.csv matches schema/jobs.json columns and has synthetic descriptions
    with (demo / "jobs.csv").open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        assert reader.fieldnames == JOBS_SCHEMA["x-columns"]
        rows = list(reader)

    assert len(rows) >= 50
    props = JOBS_SCHEMA["properties"]
    valid_work_modes = set(props["work_mode"]["enum"])
    valid_seniorities = set(props["seniority"]["enum"])
    valid_employment_types = set(props["employment_type"]["enum"])
    for row in rows:
        for req in JOBS_SCHEMA["required"]:
            assert row[req], f"missing required field {req}"
        assert row["work_mode"] in valid_work_modes
        assert row["seniority"] in valid_seniorities
        assert row["employment_type"] in valid_employment_types

    described = [r for r in rows if len(r["description"].strip()) >= 120]
    assert len(described) == len(rows)

    northwind_ml = [
        r for r in rows
        if r["company"] == "Northwind Labs" and r["title"] == "Machine Learning Engineer"
    ]
    assert len(northwind_ml) == 1
    featured = northwind_ml[0]
    assert featured["status"] in {"shortlisted", "applied"}

    # 2. resume-library with locked base + tailored fork + snapshot
    lib = demo / "resume-library"
    for tag in ("ml-engineer-base", "ml-engineer-base-v1", "northwind-ml-engineer", "northwind-ml-engineer-v1"):
        item_dir = lib / tag
        assert (item_dir / "meta.json").is_file()
        assert (item_dir / "text.txt").is_file()
        assert (item_dir / "original.txt").is_file()
        text = (item_dir / "text.txt").read_text(encoding="utf-8")
        meta = json.loads((item_dir / "meta.json").read_text(encoding="utf-8"))
        assert meta["tag"] == tag
        assert meta["ext"] == "txt"
        assert meta["textHash"] == _sha256(text)
        assert isinstance(meta["version"], int) and meta["version"] >= 1
        assert isinstance(meta["resumeId"], str) and meta["resumeId"]

    base_meta = json.loads((lib / "ml-engineer-base" / "meta.json").read_text(encoding="utf-8"))
    base_snap = json.loads((lib / "ml-engineer-base-v1" / "meta.json").read_text(encoding="utf-8"))
    fork_meta = json.loads((lib / "northwind-ml-engineer" / "meta.json").read_text(encoding="utf-8"))
    fork_snap = json.loads((lib / "northwind-ml-engineer-v1" / "meta.json").read_text(encoding="utf-8"))

    assert base_meta["lockedVersion"] == 1
    assert base_snap["snapshotOf"] == "ml-engineer-base"
    assert base_snap["resumeId"] == base_meta["resumeId"]
    assert base_snap["locked"] is True
    assert base_snap["snapshotId"]

    assert fork_meta["parent"] == "ml-engineer-base-v1"
    assert fork_meta["lockedVersion"] == 1
    assert fork_snap["snapshotOf"] == "northwind-ml-engineer"
    assert fork_snap["resumeId"] == fork_meta["resumeId"]
    assert fork_snap["locked"] is True
    assert fork_snap["snapshotId"]

    # 3. cover-letters with locked v1 northwind-ml-engineer
    cl_dir = demo / "cover-letters" / "northwind-ml-engineer"
    cl_text = (cl_dir / "text.md").read_text(encoding="utf-8")
    cl_v1 = (cl_dir / "versions" / "v1.md").read_text(encoding="utf-8")
    cl_meta = json.loads((cl_dir / "meta.json").read_text(encoding="utf-8"))
    assert cl_text == cl_v1
    assert cl_meta["tag"] == "northwind-ml-engineer"
    assert cl_meta["format"] == "standard"
    assert cl_meta["version"] == 1
    assert cl_meta["lockedVersion"] == 1
    assert cl_meta["jobId"] == featured["job_id"]
    assert cl_meta["resumeTag"] == "northwind-ml-engineer"
    assert cl_meta["textHash"] == _sha256(cl_text)
    assert len(cl_meta["versions"]) == 1
    assert cl_meta["versions"][0]["version"] == 1
    assert cl_meta["versions"][0]["textHash"] == cl_meta["textHash"]

    # 4. submitted.json & submitted_cover_letters.json link featured job
    submitted = json.loads((demo / "submitted.json").read_text(encoding="utf-8"))
    sub_entry = submitted[featured["job_id"]]
    assert sub_entry["tag"] == "northwind-ml-engineer-v1"
    assert sub_entry["version"] == 1
    assert sub_entry["textHash"] == fork_snap["textHash"]
    assert sub_entry["snapshotId"] == fork_snap["snapshotId"]
    assert isinstance(sub_entry["at"], str) and sub_entry["at"]

    sub_cl = json.loads((demo / "submitted_cover_letters.json").read_text(encoding="utf-8"))
    cl_entry = sub_cl[featured["job_id"]]
    assert cl_entry["tag"] == "northwind-ml-engineer"
    assert cl_entry["version"] == 1
    assert cl_entry["textHash"] == cl_meta["textHash"]
    assert isinstance(cl_entry["at"], str) and cl_entry["at"]

    # 5. status_log.jsonl has valid transitions for tracked jobs
    log_lines = (demo / "status_log.jsonl").read_text(encoding="utf-8").strip().splitlines()
    assert len(log_lines) >= 20
    row_by_id = {r["job_id"]: r for r in rows}
    seen_log_ids = set()
    for line in log_lines:
        entry = json.loads(line)
        assert entry["job_id"] in row_by_id
        assert isinstance(entry["from"], str)
        assert isinstance(entry["to"], str) and entry["to"]
        assert isinstance(entry["at"], str) and entry["at"]
        seen_log_ids.add(entry["job_id"])
    assert featured["job_id"] in seen_log_ids

    # 6. scrape config, history, status with source_runs
    scrape_cfg = json.loads((demo / "scrape_config.json").read_text(encoding="utf-8"))
    assert scrape_cfg["job"] and scrape_cfg["location"] and scrape_cfg["site_name"]
    scrape_status = json.loads((demo / "scrape_status.json").read_text(encoding="utf-8"))
    assert scrape_status["status"] == "done"
    assert isinstance(scrape_status["source_runs"], list) and len(scrape_status["source_runs"]) >= 3
    for sr in scrape_status["source_runs"]:
        for key in ("site", "attempts", "succeeded", "failed", "skipped", "jobs", "duration_ms", "error"):
            assert key in sr
    scrape_hist = json.loads((demo / "scrape_history.json").read_text(encoding="utf-8"))
    assert isinstance(scrape_hist, list) and len(scrape_hist) >= 3
