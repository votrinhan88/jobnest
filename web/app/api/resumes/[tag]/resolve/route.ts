import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { resolveFork, type ResolveForkRequest } from "@/server/resumes/library";
import type { MergePick } from "@/shared/lib/resumes/merge";

type Context = { params: Promise<{ tag: string }> };

export async function POST(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;
  if (typeof payload.forkHash !== "string" || typeof payload.parentTag !== "string") {
    return Response.json({ error: "Missing forkHash or parentTag." }, { status: 400 });
  }

  const req: ResolveForkRequest =
    typeof payload.document === "string"
      ? { forkHash: payload.forkHash, parentTag: payload.parentTag, document: payload.document }
      : {
          forkHash: payload.forkHash,
          parentTag: payload.parentTag,
          picks: Array.isArray(payload.picks) ? (payload.picks as MergePick[]) : ([] as MergePick[]),
        };

  if (typeof payload.document !== "string" && !Array.isArray(payload.picks)) {
    return Response.json({ error: "Invalid merge selection.", reason: "invalid_pick" }, { status: 422 });
  }
  if (typeof payload.document === "string" && Array.isArray(payload.picks)) {
    return Response.json({ error: "Invalid merge selection.", reason: "invalid_pick" }, { status: 422 });
  }

  const { tag } = await params;
  const result = await resolveFork(profile, tag, req);
  if (result.ok) {
    return Response.json({
      changed: result.changed,
      version: result.version,
      parent: result.parent,
      moved: result.moved,
    });
  }

  switch (result.reason) {
    case "not_found":
      return Response.json({ error: "Resume not found.", reason: "not_found" }, { status: 404 });
    case "locked":
      return Response.json({ error: "Locked. Cannot change.", reason: "locked" }, { status: 409 });
    case "stale":
      return Response.json({ error: "The fork or parent changed. Reload the page.", reason: "stale" }, { status: 409 });
    case "no_conflicts":
      return Response.json({ error: "No conflicts to resolve.", reason: "no_conflicts" }, { status: 409 });
    case "no_parent":
      return Response.json({ error: "This resume has no parent.", reason: "no_parent" }, { status: 422 });
    case "invalid_pick":
      return Response.json({ error: "Invalid merge selection.", reason: "invalid_pick" }, { status: 422 });
    default:
      return Response.json({ error: "Pick a valid resume tag.", reason: "invalid_tag" }, { status: 400 });
  }
}
