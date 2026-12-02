import importlib
import inspect

import pytest

from jobnest.scrape.job_scraper import JobScraper

MIXINS = {
    "jobnest.jobs.identity": (
        "IdentityMixin",
        ["_content_hash", "_slugify", "_clean_str", "_make_job_id", "_normalize_text", "_role_key",
         "_normalize_url", "_site_id_key", "_fallback_key", "_identity_key", "_is_empty", "_is_true", "_has_text"],
    ),
    "jobnest.jobs.upsert": (
        "UpsertMixin",
        ["_upsert", "_merge_run_row", "_update_row", "_resolve_duplicates", "_dedupe_exact",
         "_mark_role_duplicates", "_index_identity", "_count_canonical_rows_in_frame", "_concat"],
    ),
    "jobnest.jobs.lifecycle": ("LifecycleMixin", ["_add_lifecycle", "_close_gone_jobs"]),
}

CASES = [(module, mixin, name) for module, (mixin, names) in MIXINS.items() for name in names]


@pytest.mark.parametrize("module,mixin,name", CASES)
def test_method_is_defined_in_its_mixin_and_still_on_the_scraper(module, mixin, name):
    owner = getattr(importlib.import_module(module), mixin)
    assert name in vars(owner)
    assert name not in vars(JobScraper)
    assert issubclass(JobScraper, owner)
    assert getattr(JobScraper, name) is not None


@pytest.mark.parametrize("module", MIXINS)
def test_mixin_modules_do_not_import_the_scraper(module):
    source = inspect.getsource(importlib.import_module(module))
    assert "import scraper" not in source
    assert "from scraper" not in source


def test_the_preserved_columns_live_next_to_the_upsert():
    from jobnest.jobs.upsert import UpsertMixin

    assert "_PRESERVE_ON_UPSERT" in vars(UpsertMixin)
    assert "_PRESERVE_ON_UPSERT" not in vars(JobScraper)
