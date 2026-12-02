import { checkInstalledJobspy } from "@/server/jobspy-version";

export async function GET() {
  return Response.json(await checkInstalledJobspy());
}
