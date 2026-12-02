import { MergeResolver } from "@/features/resumes/ui/merge-resolver";

export default async function ResumeMergePage({
  searchParams,
}: {
  searchParams: Promise<{ tag?: string | string[] }>;
}) {
  const resolved = await searchParams;
  const raw = resolved.tag;
  const tag = typeof raw === "string" ? raw : Array.isArray(raw) ? (raw[0] ?? "") : "";
  return <MergeResolver tag={tag} />;
}
