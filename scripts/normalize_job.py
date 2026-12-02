"""Geocode one job in a jobs.csv file and fill its region and facets."""
import argparse

from jobnest.scrape.job_scraper import JobScraper


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save_path", required=True, help="Path to the jobs.csv file, for example data/myprofile/jobs.csv")
    parser.add_argument("--job_id", required=True, help="The job_id of the row to normalize")
    args = parser.parse_args()
    print("Normalized." if JobScraper(verbose=0).normalize_job(args.save_path, args.job_id) else "Job not found.")


if __name__ == "__main__":
    main()
