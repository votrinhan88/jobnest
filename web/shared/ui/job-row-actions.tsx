import type { Job, JobStatus } from "@/shared/types/csv";
import { StatusMenu } from "@/shared/ui/status-menu";
import { StatusActionButton } from "@/shared/ui/status-icon";
import type { ChangeStatus } from "@/shared/lib/applications-types";

// The buttons are the usual next steps only. Every other move is in the status menu.
interface RowAction {
  status: JobStatus;
  verb: string;
}

const ACTIONS: Partial<Record<JobStatus, RowAction[]>> = {
  shortlisted: [{ status: "applied", verb: "Apply" }],
  applied: [{ status: "interview", verb: "Interview" }],
  interview: [{ status: "offer", verb: "Offer" }],
  offer: [
    { status: "accepted", verb: "Accept" },
    { status: "rejected", verb: "Reject" },
  ],
};

export function RowActions({ job, busy, onChange }: { job: Job; busy: boolean; onChange: ChangeStatus }) {
  return (
    <>
      {(ACTIONS[job.status] ?? []).map((action) => (
        <StatusActionButton
          key={action.status}
          status={action.status}
          verb={action.verb}
          onClick={() => onChange(job, action.status)}
          disabled={busy}
        />
      ))}
      <StatusMenu
        current={job.status}
        jobTitle={job.title || "job"}
        disabled={busy}
        onSelect={(s) => onChange(job, s)}
      />
    </>
  );
}
