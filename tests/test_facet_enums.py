import json

import pytest

from jobnest.jobs import facets
from jobnest.paths import schema_path

PROPERTIES = json.loads(schema_path().read_text(encoding="utf-8"))["properties"]


def allowed(column: str) -> set[str]:
    return set(PROPERTIES[column]["enum"])


@pytest.mark.parametrize("column", ["work_mode", "seniority", "employment_type"])
def test_schema_lists_the_allowed_values_and_allows_empty(column):
    assert "" in allowed(column)
    assert len(allowed(column)) > 3


def test_mapped_levels_and_job_types_are_in_the_schema():
    assert set(facets._LEVEL_MAP.values()) <= allowed("seniority")
    assert set(facets._JOB_TYPE_MAP.values()) <= allowed("employment_type")


@pytest.mark.parametrize(
    "title",
    ["Chief Executive Officer", "Director of Engineering", "Engineering Manager", "Tech Lead", "Principal Engineer",
     "Senior Engineer", "Junior Engineer", "Software Engineering Intern", "Software Engineer II", "Engineer", ""],
)
def test_inferred_seniority_is_an_allowed_value(title):
    assert facets.infer_seniority("", title) in allowed("seniority")


@pytest.mark.parametrize(
    "title,description",
    [("Summer Internship", ""), ("Part-time Cashier", ""), ("Temporary Clerk", ""), ("Contract Developer", ""),
     ("Volunteer Coordinator", ""), ("Full-time Analyst", ""), ("Engineer", "This is a full-time role"),
     ("Engineer", "six month contract"), ("Engineer", "")],
)
def test_inferred_employment_type_is_an_allowed_value(title, description):
    assert facets.infer_employment_type("", title, description) in allowed("employment_type")


@pytest.mark.parametrize(
    "title,location,description,is_remote",
    [("Remote Engineer", "", "", ""), ("Hybrid Analyst", "", "", ""), ("Onsite Technician", "", "", ""),
     ("Engineer", "Remote", "", ""), ("Engineer", "Austin", "work from home", ""),
     ("Engineer", "Austin", "hybrid schedule", ""), ("Engineer", "Austin", "on-site only", ""),
     ("Engineer", "Austin", "", "True"), ("Engineer", "Austin", "", "")],
)
def test_inferred_work_mode_is_an_allowed_value(title, location, description, is_remote):
    assert facets.infer_work_mode(title, location, description, is_remote) in allowed("work_mode")
