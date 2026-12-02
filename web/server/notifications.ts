import "server-only";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { atomicWriteFile, serializeFile } from "@/server/file-ops";
import { notificationsPath } from "@/server/profile-paths";
import type { FinishedCard, FinishedNotification } from "@/shared/types/notifications";

export type { FinishedNotification, Notification } from "@/shared/types/notifications";

export function progressPercent(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round(Math.min(1, Math.max(0, done / total)) * 100);
}

const MAX_NOTIFICATIONS = 50;

export async function readNotifications(profile: string): Promise<FinishedNotification[]> {
  let raw: string;
  try {
    raw = await fs.readFile(notificationsPath(profile), "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FinishedNotification[]) : [];
  } catch {
    return [];
  }
}

async function updateNotifications(
  profile: string,
  update: (cards: FinishedNotification[]) => FinishedNotification[],
): Promise<void> {
  const file = notificationsPath(profile);
  await serializeFile(file, async () => {
    const cards = update(await readNotifications(profile)).slice(0, MAX_NOTIFICATIONS);
    await atomicWriteFile(file, JSON.stringify(cards));
  });
}

export async function addNotification(profile: string, card: FinishedCard): Promise<FinishedNotification> {
  const entry = { ...card, id: randomUUID() };
  await updateNotifications(profile, (cards) => [entry, ...cards]);
  return entry;
}

export async function removeNotification(profile: string, id: string): Promise<void> {
  await updateNotifications(profile, (cards) => cards.filter((card) => card.id !== id));
}

export async function clearNotifications(profile: string): Promise<void> {
  await updateNotifications(profile, () => []);
}
