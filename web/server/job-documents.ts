import "server-only";
import { readCoverLetterMeta } from "@/server/cover-letters/meta-store";
import { withCoverLetterMutation } from "@/server/cover-letters/mutation-lock";
import { listResumes, lockResumeUnlocked } from "@/server/resumes/library";
import { withResumeMutation } from "@/server/resumes/mutation-lock";
import {
  matchesSubmittedCopy, readSubmitted, submittedLiveResume, writeSubmittedUnlocked,
} from "@/server/submitted";
import {
  prepareSubmittedCoverLetterUnlocked, readSubmittedCoverLetter,
  setSubmittedCoverLetter, writeSubmittedCoverLettersUnlocked,
} from "@/server/submitted-cover-letters";
import type { ResumeMeta } from "@/server/resumes/meta-store";
import type { SubmittedEntry } from "@/shared/types/submitted";
import type { SubmittedCoverLetterEntry } from "@/shared/types/submitted-cover-letters";

export function submittedResumeState(submitted: SubmittedEntry | null, resumes: ResumeMeta[]) {
  if (!submitted) return { submitted: null, changed: false };
  const frozen = resumes.find((meta) => matchesSubmittedCopy(submitted, meta));
  if (!frozen) return { submitted, changed: true, available: false };
  const live = submittedLiveResume(resumes, frozen);
  return {
    submitted,
    changed: !live || live.textHash !== submitted.textHash,
    available: true,
    resumeTag: live?.tag ?? frozen.tag,
  };
}

export async function readSubmittedResumeState(profile: string, jobId: string) {
  const submitted = await readSubmitted(profile, jobId);
  return submittedResumeState(submitted, submitted ? await listResumes(profile) : []);
}

export async function submittedCoverLetterState(profile: string, submitted: SubmittedCoverLetterEntry | null) {
  const meta = submitted && await readCoverLetterMeta(profile, submitted.tag);
  return { submitted, changed: !!submitted && meta?.textHash !== submitted.textHash };
}

export async function readSubmittedCoverLetterState(profile: string, jobId: string) {
  return submittedCoverLetterState(profile, await readSubmittedCoverLetter(profile, jobId));
}

async function prepareResumeUnlocked(profile: string, tag: string) {
  const locked = await lockResumeUnlocked(profile, tag);
  if (!locked.ok) return locked;
  const resumes = await listResumes(profile);
  const meta = resumes.find((item) => item.tag === locked.tag);
  if (!meta) return { ok: false as const, reason: "not_found" as const };
  return {
    ok: true as const,
    entry: {
      tag: locked.tag,
      version: meta.version,
      textHash: meta.textHash,
      snapshotId: meta.snapshotId,
    },
    resumeTag: submittedLiveResume(resumes, meta)?.tag ?? meta.tag,
  };
}

export async function attachResume(profile: string, jobId: string, tag: string | null) {
  return withResumeMutation(profile, async () => {
    const previous = await readSubmitted(profile, jobId);
    if (tag === null) {
      if (previous) await writeSubmittedUnlocked(profile, jobId, null);
      return { ok: true as const, changed: previous !== null, state: { submitted: null, changed: false } };
    }
    const result = await prepareResumeUnlocked(profile, tag);
    if (!result.ok) return result;
    const changed = !previous || !matchesSubmittedCopy(previous, result.entry);
    const submitted = changed ? await writeSubmittedUnlocked(profile, jobId, result.entry) : previous;
    return { ok: true as const, changed, state: { submitted, changed: false, available: true, resumeTag: result.resumeTag } };
  });
}

export async function attachCoverLetter(profile: string, jobId: string, tag: string | null) {
  const result = await setSubmittedCoverLetter(profile, jobId, tag);
  if (!result.ok) return result;
  return { ok: true as const, changed: result.changed, state: { submitted: result.submitted, changed: false } };
}

export function attachBothDocuments(profile: string, jobId: string, resumeTag: string | null, letterTag: string | null) {
  return withResumeMutation(profile, () => withCoverLetterMutation(profile, async () => {
    const letter = await prepareSubmittedCoverLetterUnlocked(profile, jobId, letterTag);
    if (!letter.ok) return { ...letter, document: "cover letter" as const };
    const resume = resumeTag === null ? null : await prepareResumeUnlocked(profile, resumeTag);
    if (resume && !resume.ok) return { ...resume, document: "resume" as const };

    const previous = await readSubmitted(profile, jobId);
    const resumeChanged = resume ? !previous || !matchesSubmittedCopy(previous, resume.entry) : previous !== null;
    if (resumeChanged) await writeSubmittedUnlocked(profile, jobId, resume?.entry ?? null);
    if (letter.entries) {
      try {
        await writeSubmittedCoverLettersUnlocked(profile, letter.entries);
      } catch (error) {
        try {
          if (resumeChanged) await writeSubmittedUnlocked(profile, jobId, previous);
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], "Could not attach cover letter or restore the previous resume");
        }
        throw error;
      }
    }
    return { ok: true as const, resumeChanged, coverLetterChanged: letter.entries !== null };
  }));
}
