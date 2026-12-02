import type { PaseoApi } from "@getpaseo/client";
import { z } from "zod";
import { MEMORY_CATEGORIES } from "../shared/bots.ts";
import { selectAgentConfig } from "./agent-config.ts";
import type { createMemoryStore } from "./memory.ts";

export const EXTRACTOR_METADATA_KEY = "personal-assistants.memory-extractor";

const TRIVIAL_ACK_RE = /^(ok|okay|好的|好|收到|谢谢|感谢|嗯|嗯嗯|行|可以|明白|没问题|thanks|thank you|got it)[。！!.\s]*$/i;

const operationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    category: z.enum(MEMORY_CATEGORIES),
    l0: z.string().trim().min(1).max(200),
    l1: z.string().trim().max(1200).optional(),
    l2: z.string().trim().min(1).max(32_000),
    tags: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
    entities: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    importance: z.number().int().min(1).max(5).optional(),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.enum(["update", "merge"]),
    targetId: z.string().trim().min(1).max(160),
    category: z.enum(MEMORY_CATEGORIES),
    l0: z.string().trim().max(200).optional(),
    l1: z.string().trim().max(1200).optional(),
    l2: z.string().trim().min(1).max(32_000),
    tags: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
    entities: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    importance: z.number().int().min(1).max(5).optional(),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal("forget"),
    targetId: z.string().trim().min(1).max(160),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({ action: z.literal("noop") }),
]);

const extractionResultSchema = z.object({
  operations: z.array(operationSchema).max(6),
});

function parseJsonPayload(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return JSON.parse(candidate.slice(start, end + 1));
}

function itemText(item: { type?: string; text?: string }) {
  return typeof item.text === "string" ? item.text.trim() : "";
}

export async function extractTurnMemories(input: {
  paseo: Pick<PaseoApi, "providers" | "agents" | "workspaces">;
  memory: ReturnType<typeof createMemoryStore>;
  botId: string;
  agentId: string;
  workspaceId: string;
  cwd: string;
  turnId: string;
  botExists?: () => Promise<boolean>;
}): Promise<boolean> {
  const { paseo, memory, botId, agentId, workspaceId, cwd, turnId, botExists } = input;
  const agentRef = paseo.agents?.ref?.(agentId);
  if (!agentRef?.timeline?.refetch) return false;

  const timeline = await agentRef.timeline.refetch({ direction: "tail", limit: 10, wholeTurns: true });
  const hasTurnIds = timeline.entries.some((entry) => Boolean(entry.turnId));
  const turnEntries = hasTurnIds
    ? timeline.entries.filter((entry) => entry.turnId === turnId)
    : timeline.entries;
  if (!turnEntries.length) return false;

  const skipExtraction = turnEntries.some((entry) => {
    const item = entry.item as { type?: string; name?: string };
    return (item.type === "tool_call" || item.type === "tool_use")
      && typeof item.name === "string"
      && /(?:^|__)bot_(?:mem_upsert|mem_forget|import|create)$/.test(item.name);
  });
  if (skipExtraction) return false;

  const userText = turnEntries
    .filter((entry) => entry.item.type === "user_message")
    .map((entry) => itemText(entry.item as { text?: string }))
    .filter(Boolean)
    .join("\n");
  const assistantText = turnEntries
    .filter((entry) => entry.item.type === "assistant_message")
    .map((entry) => itemText(entry.item as { text?: string }))
    .filter(Boolean)
    .join("\n");

  if (!userText || userText.length < 4 || TRIVIAL_ACK_RE.test(userText)) return false;

  const existing = (await memory.search(botId, { query: userText.slice(0, 300), limit: 5, detailLevel: "l1" })).results;
  const preLlmRevisions = new Map(existing.map((item) => [item.id, item.revision]));
  const config = await selectAgentConfig(paseo.providers, cwd);
  const helper = await paseo.workspaces.ref(workspaceId).agents.create({
    config,
    background: true,
    title: "Memory extractor",
    metadata: { [EXTRACTOR_METADATA_KEY]: botId },
  });

  let rawResponse = "";
  try {
    const prompt = [
      "You are a memory extraction module for a personal assistant. Extract ONLY durable, reusable user preferences, personal facts, upcoming events/plans, reusable experience, or explicit rules/boundaries.",
      "Never store credentials, API keys, tokens, passwords, raw logs, or transient one-off chit-chat.",
      "Existing relevant memories (use targetId when updating/merging/forgetting):",
      existing.length
        ? JSON.stringify(existing.map(({ id, category, l0, l1, tags }) => ({ targetId: id, category, l0, l1, tags })))
        : "[]",
      "Conversation turn:",
      `User: ${userText.slice(0, 2000)}`,
      assistantText ? `Assistant: ${assistantText.slice(0, 2000)}` : "",
      'Return ONLY JSON matching: {"operations":[{"action":"add|update|merge|forget|noop","targetId?":"...","category":"preferences|facts|events|experience|rules","l0":"...","l1?":"...","l2":"...","tags?":["..."],"entities?":["..."],"importance?":1..5,"reason?":"..."}]}. Use {"operations":[{"action":"noop"}]} if nothing durable should be saved.',
    ].filter(Boolean).join("\n\n");

    const runResult = await helper.run(prompt, { timeoutMs: 30_000 });
    if (runResult.status !== "idle") return false;
    const helperTimeline = await helper.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    rawResponse = helperTimeline.entries
      .filter((entry) => entry.item.type === "assistant_message")
      .map((entry) => itemText(entry.item as { text?: string }))
      .join("\n");
  } finally {
    await helper.archive().catch(() => undefined);
  }

  let parsed: z.infer<typeof extractionResultSchema>;
  try {
    const json = parseJsonPayload(rawResponse);
    const checked = extractionResultSchema.safeParse(json);
    if (!checked.success) return false;
    parsed = checked.data;
  } catch {
    return false;
  }

  if (botExists && !(await botExists())) return false;

  let changed = false;
  for (const op of parsed.operations) {
    if (op.action === "noop") continue;
    try {
      if (op.action === "add") {
        const result = await memory.upsert(botId, {
          category: op.category,
          l0: op.l0,
          l1: op.l1,
          l2: op.l2,
          tags: op.tags,
          entities: op.entities,
          importance: op.importance,
          mode: "auto",
          reason: op.reason ?? "auto-extracted",
        }, "bot");
        if (result.status === "applied") changed = true;
        continue;
      }
      const revision = preLlmRevisions.get(op.targetId);
      if (!revision) continue;
      if (op.action === "forget") {
        await memory.forget(botId, { target: op.targetId, revision, reason: op.reason ?? "auto-extracted" }, "bot");
        changed = true;
        continue;
      }
      await memory.upsert(botId, {
        id: op.targetId,
        revision,
        category: op.category,
        l0: op.l0,
        l1: op.l1,
        l2: op.l2,
        tags: op.tags,
        entities: op.entities,
        importance: op.importance,
        mode: op.action,
        reason: op.reason ?? "auto-extracted",
      }, "bot");
      changed = true;
    } catch {
      // Skip individual conflicted/missing targets so remaining operations still apply.
    }
  }
  return changed;
}
