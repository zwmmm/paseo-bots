import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import { z } from "zod";
import { REVIEW_KIND, reviewRow, type ReviewRow } from "../shared/bots.ts";
import { createSerialQueue } from "./serial-queue.ts";

type Chat = { id: string; timeline: Pick<PaseoAgentTimelineHandle, "append" | "refetch"> };
const receipts = z.array(reviewRow);

export function createReviewTimeline(root: Promise<string>) {
  const serialize = createSerialQueue();

  async function file(agentId: string) {
    const id = createHash("sha256").update(agentId).digest("hex");
    return join(await root, "review-timeline", id + ".json");
  }

  async function read(path: string): Promise<ReviewRow[]> {
    try {
      return receipts.parse(JSON.parse(await readFile(path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  function append(chat: Chat, data: ReviewRow) {
    return chat.timeline.append({ type: "plugin", id: data.id, kind: REVIEW_KIND, version: 1, data });
  }

  return {
    publish: (chat: Chat, data: ReviewRow) => serialize(async () => {
      try {
        const path = await file(chat.id);
        const rows = new Map((await read(path)).map((row) => [row.id, row]));
        rows.set(data.id, data);
        await mkdir(join(await root, "review-timeline"), { recursive: true, mode: 0o700 });
        await writeFile(path + ".tmp", JSON.stringify([...rows.values()]), { mode: 0o600 });
        await rename(path + ".tmp", path);
      } catch (error) {
        console.warn("Could not save review receipt", error);
      }

      try {
        await append(chat, data);
      } catch {
        await delay(250);
        await append(chat, data).catch((error) => console.warn("Review timeline update failed", error));
      }
    }),
    restore: (chat: Chat) => serialize(async () => {
      const missing = new Map((await read(await file(chat.id))).map((row) => [row.id, row]));
      if (!missing.size) return;
      let page = await chat.timeline.refetch({ direction: "tail", projection: "canonical" });
      for (;;) {
        if (page.error) throw new Error(page.error);
        for (const { item } of page.entries) {
          if (item.type !== "plugin" || item.kind !== REVIEW_KIND) continue;
          const saved = missing.get(item.id);
          const current = reviewRow.safeParse(item.data);
          if (saved && current.success && saved.state === current.data.state) missing.delete(item.id);
        }
        if (!missing.size || !page.hasOlder || !page.startCursor) break;
        page = await chat.timeline.refetch({ direction: "before", cursor: page.startCursor, projection: "canonical" });
      }
      for (const data of missing.values()) await append(chat, data);
    }).catch((error) => console.warn("Could not restore review timeline", chat.id, error)),
  };
}
