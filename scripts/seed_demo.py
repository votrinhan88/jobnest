"""Seed a fully synthetic 'demo' profile. All names, companies, and URLs are fictional."""
from collections import Counter
import csv
import hashlib
import json
import random
import re
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "schema" / "jobs.json"
JOB_COLUMNS: list[str] = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))["x-columns"]


def slug(s: str, n: int = 20) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower())[:n].strip("-")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def deterministic_uuid(name: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"demo.jobnest.example.test/{name}"))


def role_key(company: str, title: str) -> str:
    raw = f"{company.strip().lower()}::{title.strip().lower()}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def infer_seniority(title: str) -> str:
    low = title.lower()
    if "staff" in low or "principal" in low:
        return "lead"
    if "senior" in low:
        return "senior"
    if "junior" in low:
        return "junior"
    return "mid"


def build_description(company: str, title: str, location: str, work_mode: str, industry: str) -> str:
    return (
        f"About {company}\n"
        f"{company} builds applied {industry.lower()} platforms across Asia-Pacific from {location} ({work_mode}).\n\n"
        f"Role overview\n"
        f"As a {title}, you will design, train, evaluate, and ship production machine learning models and "
        f"data pipelines using Python, PyTorch, SQL, Docker, and Kubernetes. You will partner with product "
        f"and platform engineers on feature stores, experiment tracking, latency profiling, CI/CD, and "
        f"post-deployment monitoring.\n\n"
        f"What we look for\n"
        f"- Hands-on production Python, PyTorch, scikit-learn, and SQL engineering.\n"
        f"- Experience deploying reproducible inference services on Kubernetes with FastAPI and observability.\n"
        f"- Strong evaluation discipline covering offline benchmarks, A/B tests, and regression gates.\n"
        f"- Familiarity with Terraform, Airflow, or Ray is a plus."
    )


FEATURED_DESCRIPTION = (
    "Machine Learning Engineer\n"
    "Own real-time forecasting and ranking pipelines in Python and PyTorch, from distributed training "
    "workflows and feature stores to low-latency FastAPI inference services on Kubernetes.\n\n"
    "Requirements\n"
    "- Production Python, PyTorch, SQL, Docker, Kubernetes, and FastAPI.\n"
    "- Experience with Ray, Triton, ONNX, and Spark for high-throughput serving.\n"
    "- Strong foundations in offline benchmarks, online A/B experiments, CI/CD, cloud infrastructure, "
    "drift monitoring, and observability dashboards."
)


BASE_RESUME = """# Alex Example
Sydney, NSW | alex@example.test | [github.com/alex-example](https://github.com/alex-example) | [linkedin.com/in/alex-example](https://linkedin.com/in/alex-example)

## Summary
Machine Learning Engineer and Data Scientist with 5+ years of experience building production Python, PyTorch, and SQL systems across ranking, forecasting, and NLP workloads.

## Experience

### Senior Data Scientist, Fictional Corp :: 2023 - Present
- Built end-to-end PyTorch forecasting models in Python, cutting forecast error by 18% across 4M daily predictions.
- Shipped containerized FastAPI inference services on Kubernetes with automated CI/CD, canary rollouts, and Prometheus observability.
- Designed reproducible SQL and Airflow feature pipelines with schema validation and drift monitoring.
- Led offline benchmark suites and online A/B experiments with product and platform teams.

### Data Scientist, Placeholder Labs :: 2021 - 2023
- Developed gradient-boosted and neural ranking pipelines using Python, scikit-learn, and PyTorch for search relevance.
- Reduced feature generation runtime by 42% through vectorized SQL transforms and Parquet partitioning.
- Built evaluation harnesses tracking precision, recall, calibration, and slice-level latency regressions.

### Junior ML Engineer, Horizon Studio :: 2020 - 2021
- Maintained Dockerized model training jobs and REST scoring endpoints serving 120 RPS at p99 under 45 ms.
- Automated dataset quality checks and experiment logging across 15+ recurring model refreshes.

## Technical Skills
- **Languages & ML:** Python, PyTorch, scikit-learn, SQL, NumPy, pandas, XGBoost
- **MLOps & Cloud:** Docker, Kubernetes, FastAPI, Airflow, GitHub Actions, Prometheus, Terraform
- **Practices:** Feature stores, distributed training, model evaluation, A/B experiments, drift monitoring

## Education
### B.Sc. in Computer Science, Southern Cross University of Technology :: 2016 - 2019
- Honours thesis on calibrated uncertainty estimation for tabular neural networks."""


NORTHWIND_RESUME = """# Alex Example
Sydney, NSW | alex@example.test | [github.com/alex-example](https://github.com/alex-example) | [linkedin.com/in/alex-example](https://linkedin.com/in/alex-example)

## Summary
Machine Learning Engineer specializing in low-latency PyTorch inference, distributed training workflows, and reproducible feature stores in Python and Kubernetes for real-time forecasting and ranking systems.

## Experience

### Senior Data Scientist, Fictional Corp :: 2023 - Present
- Owned end-to-end real-time forecasting and ranking pipelines in Python and PyTorch, improving forecast accuracy by 18% at 4M predictions/day.
- Scaled distributed training workflows and maintained a shared feature store powering 6 production models with zero training-serving skew.
- Deployed containerized FastAPI inference services on Kubernetes with sub-35 ms p99 latency, CI/CD gates, and observability dashboards.
- Partnered with product engineers on offline benchmarks, online A/B experiments, and automated drift monitoring alerts.

### Data Scientist, Placeholder Labs :: 2021 - 2023
- Architected multi-stage ranking models in Python, PyTorch, and SQL serving 2.5M daily search requests.
- Cut feature pipeline runtime by 42% via incremental SQL transforms and partitioned storage.
- Built deterministic evaluation harnesses verifying ranking quality, calibration, and latency budgets before every release.

### Junior ML Engineer, Horizon Studio :: 2020 - 2021
- Containerized training and serving workloads with Docker and Kubernetes, reducing deployment rollback time from 40 minutes to 3 minutes.
- Built regression test suites and cloud infrastructure telemetry for real-time scoring APIs.

## Technical Skills
- **Core ML:** Python, PyTorch, distributed training, forecasting, ranking, scikit-learn, SQL
- **Inference & Platform:** FastAPI, Docker, Kubernetes, feature stores, CI/CD, cloud infrastructure, observability dashboards
- **Evaluation:** Offline benchmarks, online A/B experiments, drift monitoring, latency profiling

## Education
### B.Sc. in Computer Science, Southern Cross University of Technology :: 2016 - 2019
- First Class Honours in Machine Learning Systems."""


BLUE_HARBOR_RESUME = """# Alex Example
Sydney, NSW | alex@example.test | [github.com/alex-example](https://github.com/alex-example) | [linkedin.com/in/alex-example](https://linkedin.com/in/alex-example)

## Summary
Applied AI Engineer with 5+ years of production Python, PyTorch, and NLP systems experience, focused on retrieval pipelines, LLM evaluation harnesses, and low-latency APIs.

## Experience

### Senior Data Scientist, Fictional Corp :: 2023 - Present
- Designed semantic retrieval and reranking services in Python and PyTorch supporting 1.2M weekly document queries.
- Built automated evaluation benchmarks measuring groundedness, retrieval recall, and p95 latency in CI/CD.
- Deployed containerized FastAPI services on Kubernetes with structured tracing and drift monitoring.

### Data Scientist, Placeholder Labs :: 2021 - 2023
- Shipped neural search ranking pipelines in Python, PyTorch, and SQL, raising click-through rate by 11%.
- Partnered with product engineering on online A/B tests and error-analysis tooling.

## Technical Skills
- **AI & NLP:** Python, PyTorch, retrieval, reranking, embeddings, evaluation harnesses, SQL
- **Infrastructure:** FastAPI, Docker, Kubernetes, CI/CD, observability

## Education
### B.Sc. in Computer Science, Southern Cross University of Technology :: 2016 - 2019"""


NORTHWIND_COVER_LETTER = """# Alex Example
Sydney, NSW | alex@example.test

Hiring Team
Northwind Labs
Sydney, NSW

Dear Hiring Team,

I am writing to apply for the Machine Learning Engineer role at Northwind Labs. Over the past five years, I have built and operated real-time forecasting and ranking pipelines in Python and PyTorch, taking models from offline benchmarks through containerized FastAPI deployment on Kubernetes.

At Fictional Corp, I own our production forecasting stack serving four million daily predictions. To eliminate training-serving skew across six models, I designed a reproducible feature store backed by incremental SQL pipelines and automated drift monitoring. I also led the migration to automated CI/CD evaluation gates and observability dashboards, cutting p99 inference latency below 35 ms while maintaining a steady cadence of online A/B experiments with product engineers.

Northwind Labs' focus on reliable, low-latency forecasting for enterprise logistics closely matches the systems I enjoy building most. I would welcome the chance to bring my experience across PyTorch modeling, Kubernetes serving, and pragmatic evaluation to your Sydney team.

Thank you for your time and consideration.

Sincerely,
Alex Example"""


def write_resume_pair(
    lib_dir: Path,
    tag: str,
    text: str,
    imported_at: str,
    *,
    parent: str | None = None,
    edited: bool = False,
    edited_at: str | None = None,
    lock: bool = True,
) -> dict[str, object]:
    cleaned = text.replace("\r\n", "\n").strip()
    text_hash = sha256_hex(cleaned)
    resume_id = deterministic_uuid(f"resume/{tag}")

    live_dir = lib_dir / tag
    live_dir.mkdir(parents=True, exist_ok=True)
    (live_dir / "original.txt").write_text(cleaned, encoding="utf-8")
    (live_dir / "text.txt").write_text(cleaned, encoding="utf-8")
    live_meta: dict[str, object] = {
        "tag": tag,
        "ext": "txt",
        "importedAt": imported_at,
        "resumeId": resume_id,
        "version": 1,
        "textHash": text_hash,
    }
    if parent is not None:
        live_meta["parent"] = parent
    if edited:
        live_meta["edited"] = True
        live_meta["editedAt"] = edited_at or imported_at
    if lock:
        live_meta["lockedVersion"] = 1
    (live_dir / "meta.json").write_text(json.dumps(live_meta, indent=2), encoding="utf-8")

    snap_meta: dict[str, object] = {}
    if lock:
        snap_tag = f"{tag}-v1"
        snap_dir = lib_dir / snap_tag
        snap_dir.mkdir(parents=True, exist_ok=True)
        (snap_dir / "original.txt").write_text(cleaned, encoding="utf-8")
        (snap_dir / "text.txt").write_text(cleaned, encoding="utf-8")
        snap_meta = {
            "tag": snap_tag,
            "ext": "txt",
            "importedAt": imported_at,
            "resumeId": resume_id,
            "version": 1,
            "textHash": text_hash,
            "snapshotOf": tag,
            "snapshotId": deterministic_uuid(f"snapshot/{snap_tag}"),
            "locked": True,
        }
        if edited:
            snap_meta["edited"] = True
            snap_meta["editedAt"] = edited_at or imported_at
        (snap_dir / "meta.json").write_text(json.dumps(snap_meta, indent=2), encoding="utf-8")

    return {"live": live_meta, "snapshot": snap_meta}


def seed_demo(base_dir: Path) -> None:
    root = base_dir / "data" / "demo"
    root.mkdir(parents=True, exist_ok=True)

    rng = random.Random(42)
    now = datetime.now(timezone.utc).replace(hour=9, minute=0, second=0, microsecond=0)
    latest_crawl = iso_utc(now - timedelta(hours=2))

    companies = [
        ("Northwind Labs", "Cloud & Logistics AI", "501-1000"),
        ("Lumen Analytics", "Enterprise Analytics", "201-500"),
        ("Blue Harbor AI", "Applied AI", "51-200"),
        ("Kestrel Data", "Data Infrastructure", "201-500"),
        ("Orchid Systems", "Developer Tools", "51-200"),
        ("Vantage Robotics", "Robotics", "201-500"),
        ("Quokka Cloud", "Cloud Infrastructure", "501-1000"),
        ("Mangrove Health", "Digital Health", "201-500"),
        ("Fable Works", "Creative Software", "51-200"),
        ("Cobalt Retail", "E-Commerce", "1001-5000"),
        ("Summit Genomics", "Biotech", "201-500"),
        ("Tidewater Energy", "Climate Tech", "501-1000"),
        ("Pixel Forge", "Computer Graphics", "51-200"),
        ("Aurora Fintech", "Financial Technology", "501-1000"),
        ("Banyan Logistics", "Supply Chain", "1001-5000"),
        ("Zephyr Mobility", "Autonomous Systems", "201-500"),
        ("Nimbus Security", "Cybersecurity", "501-1000"),
        ("Redwood Learning", "EdTech", "201-500"),
        ("Sable Media", "Digital Media", "201-500"),
        ("Helix Bio", "Computational Biology", "51-200"),
    ]
    titles = [
        "Data Scientist",
        "Machine Learning Engineer",
        "AI Engineer",
        "Senior Data Scientist",
        "Research Scientist",
        "MLOps Engineer",
        "Applied Scientist",
        "Data Analyst",
        "NLP Engineer",
        "Computer Vision Engineer",
        "Analytics Engineer",
        "Staff Machine Learning Engineer",
    ]
    locs = [
        ("Sydney, NSW, Australia", "Australia", "NSW", "Sydney", "False", "hybrid"),
        ("Melbourne, VIC, Australia", "Australia", "VIC", "Melbourne", "False", "hybrid"),
        ("Brisbane, QLD, Australia", "Australia", "QLD", "Brisbane", "False", "onsite"),
        ("Ho Chi Minh City, Vietnam", "Vietnam", "", "Ho Chi Minh City", "False", "hybrid"),
        ("Hanoi, Vietnam", "Vietnam", "", "Hanoi", "False", "onsite"),
        ("Remote, Australia", "Australia", "", "", "True", "remote"),
        ("Canberra, ACT, Australia", "Australia", "ACT", "Canberra", "False", "hybrid"),
        ("Perth, WA, Australia", "Australia", "WA", "Perth", "False", "onsite"),
    ]
    sites = ["linkedin", "indeed", "glassdoor"]

    def make_row(
        *,
        company: str,
        industry: str,
        employees: str,
        title: str,
        loc_tuple: tuple[str, str, str, str, str, str],
        site: str,
        posted_days_ago: int,
        lo: int | None,
        hi: int | None,
        status: str,
        status_updated_at: str,
        first_seen_at: str,
        last_seen_at: str,
        description: str,
        board_id: str,
    ) -> dict[str, str]:
        loc, country, region, city, is_remote, work_mode = loc_tuple
        url = f"https://jobs.example.test/{site}/{slug(company)}/{board_id}"
        direct_url = f"https://careers.{slug(company)}.example.test/roles/{board_id}"
        job_id = f"{slug(company)}-{slug(title)}-{hashlib.md5(url.encode()).hexdigest()[:8]}"
        posted = (now - timedelta(days=posted_days_ago)).date().isoformat()
        row = {col: "" for col in JOB_COLUMNS}
        row.update({
            "job_url": url,
            "title": title,
            "company": company,
            "location": loc,
            "date_posted": posted,
            "interval": "yearly" if lo is not None else "",
            "min_amount": str(lo) if lo is not None else "",
            "max_amount": str(hi) if hi is not None else "",
            "currency": "AUD" if lo is not None else "",
            "is_remote": is_remote,
            "id": board_id,
            "site": site,
            "job_url_direct": direct_url,
            "job_type": "fulltime",
            "salary_source": "direct_data" if lo is not None else "",
            "job_level": infer_seniority(title).title(),
            "job_function": "Engineering",
            "listing_type": "organic",
            "description": description,
            "company_industry": industry,
            "company_url": f"https://{slug(company)}.example.test",
            "company_num_employees": employees,
            "job_id": job_id,
            "status": status,
            "status_updated_at": status_updated_at,
            "region": region,
            "role_key": role_key(company, title),
            "first_seen_at": first_seen_at,
            "last_seen_at": last_seen_at,
            "country": country,
            "city": city,
            "work_mode": work_mode,
            "seniority": infer_seniority(title),
            "employment_type": "full_time",
        })
        return row

    rows: list[dict[str, str]] = []
    seen: set[tuple[str, str, str]] = set()

    # Featured flagship role at the top (most recent posted date) so /jobs highlights it cleanly
    featured_status_at = iso_utc(now - timedelta(days=2, hours=3))
    featured_row = make_row(
        company="Northwind Labs",
        industry="Cloud & Logistics AI",
        employees="501-1000",
        title="Machine Learning Engineer",
        loc_tuple=locs[0],
        site="linkedin",
        posted_days_ago=0,
        lo=145000,
        hi=175000,
        status="applied",
        status_updated_at=featured_status_at,
        first_seen_at=latest_crawl,
        last_seen_at=latest_crawl,
        description=FEATURED_DESCRIPTION,
        board_id="90421",
    )
    rows.append(featured_row)
    seen.add(("Northwind Labs", "Machine Learning Engineer", locs[0][0]))

    # Secondary tailored role for Blue Harbor AI
    blue_harbor_at = iso_utc(now - timedelta(days=3, hours=5))
    blue_harbor_row = make_row(
        company="Blue Harbor AI",
        industry="Applied AI",
        employees="51-200",
        title="AI Engineer",
        loc_tuple=locs[5],
        site="linkedin",
        posted_days_ago=1,
        lo=140000,
        hi=170000,
        status="interview",
        status_updated_at=blue_harbor_at,
        first_seen_at=iso_utc(now - timedelta(days=7)),
        last_seen_at=latest_crawl,
        description=build_description("Blue Harbor AI", "AI Engineer", locs[5][0], "remote", "Applied AI"),
        board_id="90422",
    )
    rows.append(blue_harbor_row)
    seen.add(("Blue Harbor AI", "AI Engineer", locs[5][0]))

    statuses = (
        ["shortlisted"] * 8
        + ["applied"] * 6
        + ["interview"] * 3
        + ["offer"] * 1
        + ["accepted"] * 1
        + ["rejected"] * 4
        + ["skipped"] * 4
        + [""] * 36
    )
    rng.shuffle(statuses)

    featured_pairs = {
        ("Northwind Labs", "Machine Learning Engineer"),
        ("Blue Harbor AI", "AI Engineer"),
    }

    for idx, status in enumerate(statuses):
        while True:
            comp_name, industry, employees = rng.choice(companies)
            t = rng.choice(titles)
            loc_tuple = rng.choice(locs)
            if (comp_name, t) not in featured_pairs and (comp_name, t, loc_tuple[0]) not in seen:
                seen.add((comp_name, t, loc_tuple[0]))
                break
        site = rng.choice(sites)
        posted_days = rng.randint(1, 21)
        has_pay = rng.random() < 0.78
        lo = rng.choice([105, 115, 125, 135, 145, 155]) * 1000 if has_pay else None
        hi = lo + rng.choice([20, 25, 30, 35]) * 1000 if lo is not None else None
        first_seen_days = min(posted_days, rng.randint(0, 10))
        first_seen_at = latest_crawl if first_seen_days == 0 else iso_utc(now - timedelta(days=first_seen_days, hours=2))
        upd = (
            iso_utc(now - timedelta(days=rng.randint(1, 14), hours=rng.randint(1, 18)))
            if status
            else ""
        )
        board_id = str(10000 + idx * 137 + rng.randint(1, 99))
        desc = build_description(comp_name, t, loc_tuple[0], loc_tuple[5], industry)
        rows.append(
            make_row(
                company=comp_name,
                industry=industry,
                employees=employees,
                title=t,
                loc_tuple=loc_tuple,
                site=site,
                posted_days_ago=posted_days,
                lo=lo,
                hi=hi,
                status=status,
                status_updated_at=upd,
                first_seen_at=first_seen_at,
                last_seen_at=latest_crawl,
                description=desc,
                board_id=board_id,
            )
        )

    with (root / "jobs.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=JOB_COLUMNS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)

    # 2. Resume library: locked base v1 + two tailored forks (northwind locked v1, blue-harbor draft)
    lib_dir = root / "resume-library"
    base_imported = iso_utc(now - timedelta(days=14))
    fork_imported = iso_utc(now - timedelta(days=5))
    fork_edited = iso_utc(now - timedelta(days=2, hours=5))
    bh_imported = iso_utc(now - timedelta(days=6))

    write_resume_pair(lib_dir, "ml-engineer-base", BASE_RESUME, base_imported, lock=True)
    northwind_res = write_resume_pair(
        lib_dir,
        "northwind-ml-engineer",
        NORTHWIND_RESUME,
        fork_imported,
        parent="ml-engineer-base-v1",
        edited=True,
        edited_at=fork_edited,
        lock=True,
    )
    write_resume_pair(
        lib_dir,
        "blue-harbor-ai-engineer",
        BLUE_HARBOR_RESUME,
        bh_imported,
        parent="ml-engineer-base-v1",
        edited=True,
        edited_at=iso_utc(now - timedelta(days=4)),
        lock=False,
    )

    # 3. Cover letters: locked v1 northwind-ml-engineer
    cl_tag = "northwind-ml-engineer"
    cl_dir = root / "cover-letters" / cl_tag
    cl_versions_dir = cl_dir / "versions"
    cl_versions_dir.mkdir(parents=True, exist_ok=True)
    cl_text = NORTHWIND_COVER_LETTER.replace("\r\n", "\n")
    cl_hash = sha256_hex(cl_text)
    cl_created = iso_utc(now - timedelta(days=3))
    cl_locked_at = iso_utc(now - timedelta(days=2, hours=4))
    (cl_dir / "text.md").write_text(cl_text, encoding="utf-8")
    (cl_versions_dir / "v1.md").write_text(cl_text, encoding="utf-8")
    cl_meta = {
        "tag": cl_tag,
        "format": "standard",
        "company": "Northwind Labs",
        "roleTitle": "Machine Learning Engineer",
        "jobId": featured_row["job_id"],
        "resumeTag": "northwind-ml-engineer",
        "version": 1,
        "lockedVersion": 1,
        "textHash": cl_hash,
        "createdAt": cl_created,
        "updatedAt": cl_locked_at,
        "versions": [
            {
                "version": 1,
                "textHash": cl_hash,
                "lockedAt": cl_locked_at,
            }
        ],
    }
    (cl_dir / "meta.json").write_text(json.dumps(cl_meta, indent=2), encoding="utf-8")

    # 4. submitted.json & submitted_cover_letters.json
    nw_snap = northwind_res["snapshot"]
    submitted = {
        featured_row["job_id"]: {
            "tag": nw_snap["tag"],
            "version": nw_snap["version"],
            "textHash": nw_snap["textHash"],
            "snapshotId": nw_snap["snapshotId"],
            "at": featured_status_at,
        }
    }
    (root / "submitted.json").write_text(json.dumps(submitted, indent=2), encoding="utf-8")

    submitted_cover_letters = {
        featured_row["job_id"]: {
            "tag": cl_tag,
            "version": 1,
            "textHash": cl_hash,
            "at": featured_status_at,
        }
    }
    (root / "submitted_cover_letters.json").write_text(
        json.dumps(submitted_cover_letters, indent=2), encoding="utf-8"
    )

    # 5. status_log.jsonl with forward status transitions for tracked jobs
    stage_paths = {
        "shortlisted": ["shortlisted"],
        "applied": ["shortlisted", "applied"],
        "interview": ["shortlisted", "applied", "interview"],
        "offer": ["shortlisted", "applied", "interview", "offer"],
        "accepted": ["shortlisted", "applied", "interview", "offer", "accepted"],
        "rejected": ["shortlisted", "applied", "rejected"],
    }
    log_entries: list[dict[str, str]] = []
    for row in rows:
        path = stage_paths.get(row["status"])
        if not path:
            continue
        end_dt = datetime.fromisoformat(row["status_updated_at"].replace("Z", "+00:00"))
        prev_status = ""
        step_count = len(path)
        for step_idx, target in enumerate(path):
            days_before_end = (step_count - 1 - step_idx) * 3
            step_at = iso_utc(end_dt - timedelta(days=days_before_end))
            log_entries.append({
                "job_id": row["job_id"],
                "from": prev_status,
                "to": target,
                "at": step_at,
            })
            prev_status = target
    (root / "status_log.jsonl").write_text(
        "".join(json.dumps(entry) + "\n" for entry in log_entries),
        encoding="utf-8",
    )

    # 6. scrape_config.json, scrape_history.json, scrape_status.json, scrape.log
    scrape_config = {
        "job": ["Data Scientist", "Machine Learning Engineer", "AI Engineer"],
        "location": ["Australia", "Vietnam"],
        "results_wanted": 20,
        "site_name": ["linkedin", "indeed", "glassdoor"],
        "workers": 4,
        "title_exclude": ["Intern", "Graduate"],
        "exclude_companies": [],
        "companies": [
            "greenhouse:northwind:Northwind Labs",
            "lever:blueharbor:Blue Harbor AI",
        ],
        "providers": ["greenhouse", "lever", "ashby", "workday"],
        "schedule": "0 9 * * 1-5",
        "backfill_descriptions": True,
    }
    (root / "scrape_config.json").write_text(json.dumps(scrape_config, indent=2), encoding="utf-8")

    latest_source_runs = [
        {
            "site": "linkedin",
            "attempts": 6,
            "succeeded": 6,
            "failed": 0,
            "skipped": 0,
            "jobs": 28,
            "duration_ms": 48200,
            "error": None,
        },
        {
            "site": "indeed",
            "attempts": 6,
            "succeeded": 6,
            "failed": 0,
            "skipped": 0,
            "jobs": 21,
            "duration_ms": 31400,
            "error": None,
        },
        {
            "site": "glassdoor",
            "attempts": 6,
            "succeeded": 5,
            "failed": 1,
            "skipped": 0,
            "jobs": 9,
            "duration_ms": 22700,
            "error": "HTTP 429 on 1 query",
        },
        {
            "site": "greenhouse:northwind",
            "attempts": 1,
            "succeeded": 1,
            "failed": 0,
            "skipped": 0,
            "jobs": 4,
            "duration_ms": 1850,
            "error": None,
        },
        {
            "site": "lever:blueharbor",
            "attempts": 1,
            "succeeded": 1,
            "failed": 0,
            "skipped": 0,
            "jobs": 3,
            "duration_ms": 1420,
            "error": None,
        },
    ]

    latest_start = now - timedelta(hours=2, minutes=6)
    latest_finish = now - timedelta(hours=2)
    latest_run = {
        "status": "done",
        "started_at": iso_utc(latest_start),
        "finished_at": iso_utc(latest_finish),
        "new_jobs": 18,
        "total_jobs": len(rows),
        "error": None,
        "pid": None,
        "source_runs": latest_source_runs,
    }
    hist = [
        latest_run,
        {
            "status": "done",
            "started_at": iso_utc(now - timedelta(days=2, minutes=7)),
            "finished_at": iso_utc(now - timedelta(days=2)),
            "new_jobs": 14,
            "total_jobs": len(rows) - 18,
            "error": None,
            "pid": None,
            "source_runs": [],
        },
        {
            "status": "error",
            "started_at": iso_utc(now - timedelta(days=5, minutes=1)),
            "finished_at": iso_utc(now - timedelta(days=5)),
            "new_jobs": None,
            "total_jobs": None,
            "error": "LinkedIn returned HTTP 429",
            "pid": None,
            "source_runs": [],
        },
        {
            "status": "done",
            "started_at": iso_utc(now - timedelta(days=9, minutes=8)),
            "finished_at": iso_utc(now - timedelta(days=9)),
            "new_jobs": 33,
            "total_jobs": 33,
            "error": None,
            "pid": None,
            "source_runs": [],
        },
    ]
    (root / "scrape_history.json").write_text(json.dumps(hist, indent=2), encoding="utf-8")
    (root / "scrape_status.json").write_text(json.dumps(latest_run, indent=2), encoding="utf-8")
    (root / "scrape.log").write_text(
        "[1/6] Scraping 'Data Scientist' in Australia (linkedin, indeed, glassdoor)\n"
        "[2/6] Scraping 'Machine Learning Engineer' in Australia (linkedin, indeed, glassdoor)\n"
        "[3/6] Scraping 'AI Engineer' in Australia (linkedin, indeed, glassdoor)\n"
        "[4/6] Scraping 'Data Scientist' in Vietnam (linkedin, indeed, glassdoor)\n"
        "[5/6] Scraping 'Machine Learning Engineer' in Vietnam (linkedin, indeed, glassdoor)\n"
        "[6/6] Scraping 'AI Engineer' in Vietnam (linkedin, indeed, glassdoor)\n"
        "Fetching company boards: greenhouse:northwind, lever:blueharbor\n"
        f"Found 18 new jobs; saved {len(rows)} total jobs to jobs.csv\n",
        encoding="utf-8",
    )

    (root / "cv.md").write_text(BASE_RESUME + "\n", encoding="utf-8")

    print(len(rows), "jobs;", dict(Counter(r["status"] or "(none)" for r in rows)))


if __name__ == "__main__":
    seed_demo(Path(sys.argv[1]))
