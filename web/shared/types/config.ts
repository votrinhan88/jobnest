export interface ScrapeConfig {
  job: string[];
  location: string[];
  results_wanted: number;
  site_name: string[];
  workers: number;
  title_exclude: string[];
  exclude_companies: string[];
  companies: string[];
  providers: string[];
  schedule: string | null;
  backfill_descriptions: boolean;
}
