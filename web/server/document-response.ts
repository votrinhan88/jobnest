import "server-only";
import { stat } from "node:fs/promises";
import { hashText } from "@/server/hash";

export async function documentResponse<Meta>(
  request: Request, profile: string, meta: Meta, file: string,
  readText: () => Promise<string | null>,
  body: (text: string | null) => Response,
): Promise<Response> {
  const info = await stat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const stamp = info && [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
  const etag = `"${hashText(JSON.stringify([profile, meta, stamp]))}"`;
  if (info && request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag } });
  }
  const response = body(await readText());
  if (response.ok && info) response.headers.set("ETag", etag);
  return response;
}
