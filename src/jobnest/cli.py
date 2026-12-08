import argparse
import json
import sys

from jobnest.scrape.descriptions import fetch_description_for, list_missing_descriptions
from jobnest.scrape.job_scraper import JobScraper


DEFAULT_SITES = ["linkedin", "zip_recruiter", "indeed"]


def build_parser() -> argparse.ArgumentParser:
    # fmt: off
    parser = argparse.ArgumentParser(description="Scrape job postings from multiple job sites.")
    required_group = parser.add_argument_group('Required for searches')
    required_group.add_argument("--job", type=str, nargs='+', action="extend", help="Job title(s) to search for.")
    required_group.add_argument("--job_file", type=str, help="Path to a text file with one job title per line.")
    required_group.add_argument("--location", type=str, nargs='+', action="extend", help="Location(s) to search in.")

    description_group = parser.add_mutually_exclusive_group()
    description_group.add_argument("--fetch_description_for", metavar="JOB_ID", help="Fetch the description for one LinkedIn job.")
    description_group.add_argument("--list_missing_descriptions", action="store_true", help="List open LinkedIn jobs with no description.")

    optional_group = parser.add_argument_group('Optional arguments')
    optional_group.add_argument("--save_path", type=str, default="./jobs.csv", help="Path to save the resulting CSV file.")
    optional_group.add_argument("--results_wanted", type=int, default=10, help="Number of job results to fetch per (job, location) pair.")
    optional_group.add_argument("--site_name", type=str, nargs='+', action="extend", help="List of job sites to scrape from.")
    optional_group.add_argument("--company", type=str, nargs='+', action="extend", help="Company boards to crawl directly, for example greenhouse:acme:Acme Corporation or lever:acme:Acme Corporation.")
    optional_group.add_argument("--verbose", type=int, default=1, help="Verbosity level: 0 (errors only), 1 (errors + warnings), 2 (all logs)")
    optional_group.add_argument("--workers", type=int, default=4, help="Number of parallel scraping workers (default: 4)")
    optional_group.add_argument("--overwrite", action="store_true", help="Overwrite existing CSV instead of appending")
    optional_group.add_argument("--title_include", type=str, nargs='+', action="extend", help="Keep only jobs whose title contains any of these terms (case-insensitive)")
    optional_group.add_argument("--title_exclude", type=str, nargs='+', action="extend", help="Drop jobs whose title contains any of these terms (case-insensitive)")
    optional_group.add_argument("--exclude_companies", type=str, nargs='+', action="extend", help="Drop jobs from these companies (exact match, case-insensitive)")
    optional_group.add_argument("--exclude_companies_file", type=str, help="Path to a text file with one excluded company per line")

    auxiliary_group = parser.add_argument_group('Auxiliary arguments')
    auxiliary_group.add_argument("--distance", type=int, default=50, help="Distance in miles (default: 50)")
    auxiliary_group.add_argument("--job_type", type=str, choices=["fulltime", "parttime", "internship", "contract"], help="Job type")
    auxiliary_group.add_argument("--proxies", type=str, nargs='+', action="extend", help="Proxy list, e.g. user:pass@host:port")
    auxiliary_group.add_argument("--is_remote", action="store_true", help="Filter for remote jobs")
    auxiliary_group.add_argument("--easy_apply", action="store_true", help="Filter for jobs hosted on the job board site")
    auxiliary_group.add_argument("--user_agent", type=str, help="Override the default user agent")
    auxiliary_group.add_argument("--description_format", type=str, choices=["markdown", "html"], default="markdown", help="Format type of the job descriptions")
    auxiliary_group.add_argument("--offset", type=int, help="Start search from an offset")
    auxiliary_group.add_argument("--hours_old", type=int, help="Filter jobs by hours since posted")
    auxiliary_group.add_argument("--fetch_description", "--linkedin_fetch_description", dest="fetch_description", action=argparse.BooleanOptionalAction, default=True, help="Fetch full descriptions during searches on boards other than LinkedIn. The default is on.")
    auxiliary_group.add_argument("--linkedin_company_ids", type=int, nargs='+', action="extend", help="LinkedIn company IDs")
    auxiliary_group.add_argument("--country_indeed", type=str, help="Country filter for Indeed, Glassdoor & SEEK")
    auxiliary_group.add_argument("--enforce_annual_salary", action="store_true", help="Convert wages to annual salary")
    auxiliary_group.add_argument("--ca_cert", type=str, help="Path to CA Certificate file for proxies")
    # fmt: on
    return parser


def load_lines_file(path: str) -> list[str]:
    with open(path, 'r', encoding='utf-8') as f:
        return [line.strip() for line in f if line.strip()]


def main() -> None:
    parser = build_parser()

    if len(sys.argv) == 1:
        parser.print_help()
        sys.exit(0)

    args = parser.parse_args()
    if args.fetch_description_for is not None:
        result = fetch_description_for(args.save_path, args.fetch_description_for, args.description_format)
        output = {"job_id": args.fetch_description_for, "status": result["status"]}
        if result.get("http_status") is not None:
            output["http_status"] = result["http_status"]
        if result.get("detail"):
            output["detail"] = result["detail"]
        print(json.dumps(output))
        return
    if args.list_missing_descriptions:
        print(json.dumps({"job_ids": list_missing_descriptions(args.save_path)}))
        return

    jobs: list[str] = list(args.job or [])
    if args.job_file:
        loaded = load_lines_file(args.job_file)
        jobs.extend(loaded)
        if args.verbose > 0:
            print(f"Loaded {len(loaded)} keywords from {args.job_file}: {loaded}")

    missing = []
    if not jobs:
        missing.append("--job (or --job_file)")
    if args.location is None:
        missing.append("--location")
    if missing:
        parser.error("the following arguments are required: " + ", ".join(missing))

    exclude_companies = list(args.exclude_companies or [])
    if args.exclude_companies_file:
        exclude_companies.extend(load_lines_file(args.exclude_companies_file))

    scraper_kwargs = {
        "distance": args.distance,
        "job_type": args.job_type,
        "proxies": args.proxies,
        "is_remote": args.is_remote,
        "easy_apply": args.easy_apply,
        "user_agent": args.user_agent,
        "description_format": args.description_format,
        "offset": args.offset,
        "hours_old": args.hours_old,
        "fetch_description": args.fetch_description,
        "linkedin_company_ids": args.linkedin_company_ids,
        "country_indeed": args.country_indeed,
        "enforce_annual_salary": args.enforce_annual_salary,
        "ca_cert": args.ca_cert,
    }
    scraper_kwargs = {k: v for k, v in scraper_kwargs.items() if v is not None}

    scraper = JobScraper(verbose=args.verbose)
    scraper(
        save_path=args.save_path,
        job=jobs,
        location=args.location,
        results_wanted=args.results_wanted,
        site_name=args.site_name or DEFAULT_SITES,
        workers=args.workers,
        overwrite=args.overwrite,
        title_include=args.title_include,
        title_exclude=args.title_exclude,
        exclude_companies=exclude_companies or None,
        companies=args.company,
        **scraper_kwargs,
    )


if __name__ == "__main__":
    main()
