export type JobStatus =
  | "shortlisted"
  | "applied"
  | "interview"
  | "offer"
  | "accepted"
  | "rejected"
  | "skipped"
  | "";

export interface Job {
  job_id: string;
  title: string;
  company: string;
  location: string;
  interval: string;
  min_amount: string;
  max_amount: string;
  currency: string;
  is_remote: string;
  date_posted: string;
  job_url: string;
  status: JobStatus;
  status_updated_at: string;
  first_seen_at: string;
  last_seen_at: string;
  closed_at: string;
  closed_reason: string;
  country: string;
  city: string;
  work_mode: string;
  seniority: string;
  employment_type: string;
  [key: string]: string;
}
