import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import {
  deleteResume,
  readResumeText,
  renameResume,
  saveResumeText,
} from "@/server/resumes/library";
import path from "node:path";
import { documentResponse } from "@/server/document-response";
import { hashText } from "@/server/hash";
import { resumeLibraryItemDir } from "@/server/profile-paths";
import { readMeta, TEXT_FILE } from "@/server/resumes/meta-store";
import { isValidTag } from "@/shared/lib/tag";

type Context = { params: Promise<{ tag: string }> };

const NO_RESUME = { error: "Resume not found" };
const INVALID_TAG = { error: "Pick a valid resume tag." };

export async function GET(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const meta = isValidTag(tag) ? await readMeta(profile, tag) : null;
  if (!meta) {
    return Response.json(NO_RESUME, { status: 404 });
  }
  return documentResponse(request, profile, meta, path.join(resumeLibraryItemDir(profile, tag), TEXT_FILE),
    () => readResumeText(profile, tag), (text) => Response.json({
      meta: text !== null && meta.ext === "pdf" && !meta.edited && hashText(text) !== meta.textHash
        ? { ...meta, edited: true }
        : meta,
      text,
    }));
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as { tag?: unknown } | null;
  const to = body?.tag;
  if (typeof to !== "string" || !isValidTag(to)) {
    return Response.json(INVALID_TAG, { status: 400 });
  }

  const { tag: from } = await params;
  const result = await renameResume(profile, from, to);
  if (!result.ok) {
    if (result.reason === "not_found") return Response.json(NO_RESUME, { status: 404 });
    if (result.reason === "exists") {
      return Response.json({ error: "A resume with this tag already exists." }, { status: 409 });
    }
    if (result.reason === "locked") {
      return Response.json({ error: "A locked resume cannot change.", reason: "locked" }, { status: 409 });
    }
    if (result.reason === "reserved") {
      return Response.json({ error: "A tag cannot end in -v and a number.", reason: "reserved" }, { status: 422 });
    }
    return Response.json(INVALID_TAG, { status: 400 });
  }

  return Response.json({ tag: to });
}

export async function PUT(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  if (typeof body?.text !== "string") {
    return Response.json({ error: "Send the resume text." }, { status: 400 });
  }

  const { tag } = await params;
  const result = await saveResumeText(profile, tag, body.text);
  if (!result.ok) {
    if (result.reason === "not_found") return Response.json(NO_RESUME, { status: 404 });
    if (result.reason === "empty") {
      return Response.json({ error: "The resume text is empty." }, { status: 400 });
    }
    if (result.reason === "too_large") {
      return Response.json({ error: "The resume text is too large." }, { status: 413 });
    }
    if (result.reason === "locked") {
      return Response.json({ error: "A locked resume cannot change.", reason: "locked" }, { status: 409 });
    }
    return Response.json(INVALID_TAG, { status: 400 });
  }
  return Response.json({ version: result.version });
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const query = new URL(request.url).searchParams;
  let confirmedTags: string[] | undefined;
  const rawBody = await request.text().catch(() => "");
  if (rawBody.trim() !== "") {
    let body: { removedTags?: unknown } | null = null;
    try {
      body = JSON.parse(rawBody) as { removedTags?: unknown };
    } catch {
      body = null;
    }
    if (!Array.isArray(body?.removedTags) || body.removedTags.some((name) => typeof name !== "string" || !isValidTag(name))) {
      return Response.json({ error: "Send the confirmed resume tags." }, { status: 400 });
    }
    confirmedTags = body.removedTags;
  }
  const result = await deleteResume(profile, tag, {
    snapshots: query.get("snapshots") === "true",
    forks: query.get("forks") === "true",
  }, confirmedTags);
  if (!result.ok) {
    return result.reason === "changed"
      ? Response.json(result, { status: 409 })
      : Response.json(NO_RESUME, { status: 404 });
  }
  return Response.json(result);
}
