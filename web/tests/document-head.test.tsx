import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentHead, DocumentLinkedJob } from "@/shared/ui/document-head";

describe("DocumentHead single-line consistency", () => {
  it("renders title, version status, save status, and linked job inside the same title-line element when editing", () => {
    const { container } = render(
      <DocumentHead
        editing
        onBack={() => {}}
        title={<h2 className="section-title">research-ai-engineer-uts</h2>}
        status={<span className="resume-version">v1</span>}
        saveStatus="Saved"
        job={<DocumentLinkedJob jobId="j1" company="UTS" title="Research AI Engineer" />}
        actions={<button type="button">Export</button>}
      />
    );

    const line = container.querySelector(".resume-title-line");
    expect(line).not.toBeNull();
    const version = container.querySelector(".resume-version");
    const saveStatus = screen.getByRole("status");
    const jobLink = screen.getByRole("link", { name: "UTS · Research AI Engineer" });

    expect(version?.parentElement).toBe(line);
    expect(saveStatus.parentElement).toBe(line);
    expect(jobLink.parentElement).toBe(line);
    expect(jobLink).toHaveAttribute("href", "/jobs/j1/review");
  });

  it("shows additional linked job count when more than one job is linked", () => {
    render(<DocumentLinkedJob jobId="j1" company="UTS" title="Research AI Engineer" count={3} />);
    expect(screen.getByRole("link", { name: "UTS · Research AI Engineer (+2)" })).toHaveAttribute("href", "/jobs/j1/review");
  });
});
