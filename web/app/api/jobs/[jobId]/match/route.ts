import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { getResumeFit } from "@/server/resume-fit";

type Context = { params: Promise<{ jobId: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { jobId } = await params;
  const fit = await getResumeFit(profile, jobId);
  return fit ? Response.json(fit) : Response.json({ error: "Job not found" }, { status: 404 });
}
