import { getActiveProfile } from "@/server/profile";
import { readConfig } from "@/server/config";
import { readBackfillState } from "@/server/backfill";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const [config, state] = await Promise.all([readConfig(profile), readBackfillState(profile)]);
  if (!config.backfill_descriptions) return Response.json({ ...state, status: "off" });
  return Response.json({ ...state, status: state.status === "off" ? "idle" : state.status });
}
