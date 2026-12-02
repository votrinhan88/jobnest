import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { readResumeDownload } from "@/server/resumes/export";

type Context = { params: Promise<{ tag: string }> };

const NO_RESUME = { error: "Resume not found" };

// Quotes, backslashes, control characters and non-ASCII would break the quoted filename, so they are dropped here
// and the full name travels in filename* instead.
function asciiFileName(fileName: string): string {
  return fileName.replace(/[^\x20-\x7e]|["\\]/g, "");
}

function disposition(fileName: string, download: boolean): string {
  const kind = download ? "attachment" : "inline";
  const encoded = encodeURIComponent(fileName);
  return `${kind}; filename="${asciiFileName(fileName)}"; filename*=UTF-8''${encoded}`;
}

export async function GET(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const file = await readResumeDownload(profile, tag);
  if (!file) return Response.json(NO_RESUME, { status: 404 });

  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(file.content, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": disposition(file.filename, download),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
