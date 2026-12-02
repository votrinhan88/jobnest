export async function parseProfileName(request: Request): Promise<string | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const name = (body as Record<string, unknown>).name;
  return typeof name === "string" ? name : null;
}
