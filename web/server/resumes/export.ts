import "server-only";
import { readOriginal, readResumeText, listResumes } from "@/server/resumes/library";
import { readMeta } from "@/server/resumes/meta-store";
import { snapshotsOf } from "@/shared/lib/resumes/snapshots";

export async function readResumeDownload(profile: string, tag: string) {
  const original = await readOriginal(profile, tag);
  if (!original) return null;
  const meta = await readMeta(profile, tag);
  const text = meta?.edited ? await readResumeText(profile, tag) : null;
  if (text !== null) {
    return { filename: `${tag}.md`, contentType: "text/markdown; charset=utf-8", content: text };
  }
  return {
    filename: `${tag}.${original.ext}`,
    contentType: original.ext === "pdf" ? "application/pdf" : "text/plain; charset=utf-8",
    content: Buffer.from(original.bytes),
  };
}

export async function exportResume(profile: string, tag: string, version?: number) {
  const live = await readMeta(profile, tag);
  const meta = version === undefined || live?.locked
    ? live
    : snapshotsOf(await listResumes(profile), tag).find((snapshot) => snapshot.version === version)
      ?? (live?.version === version ? live : undefined);
  if (!meta || (version !== undefined && meta.version !== version)) return null;
  const text = await readResumeText(profile, meta.tag);
  if (text === null) return null;
  const download = meta.ext === "pdf" && !meta.edited ? await readResumeDownload(profile, meta.tag) : null;
  return {
    tag: meta.tag,
    version: meta.version,
    text,
    filename: `${meta.tag}.${meta.edited || meta.ext === "md" ? "md" : "txt"}`,
    ...(download?.contentType === "application/pdf" && Buffer.isBuffer(download.content)
      ? { pdf: { filename: download.filename, base64: download.content.toString("base64") } }
      : {}),
  };
}
