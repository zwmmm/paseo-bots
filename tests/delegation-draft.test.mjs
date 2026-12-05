import assert from "node:assert/strict";
import { test } from "node:test";
import { changeDraftDelegation, draftDelegationPrefix } from "../shared/delegation.ts";
import { delegationTimeline } from "../client/delegation-timeline.ts";

test("a chosen target writes exactly one prefix, replaces it, and removes it without changing the task", () => {
  const task = "Review the appendix.\nKeep this line.";
  const first = changeDraftDelegation(task, undefined, false, "小保安");
  assert.equal(first, "@小保安.bot " + task);
  const prefix = draftDelegationPrefix(first, ["小保安", "审阅 助手"]);
  assert.equal(changeDraftDelegation(first, prefix, false, "小保安"), first);
  assert.equal(changeDraftDelegation(first, prefix, false, "审阅 助手"), undefined);
  const next = changeDraftDelegation(first, prefix, true, "审阅 助手");
  assert.equal(next, "@审阅 助手.bot " + task);
  assert.equal(changeDraftDelegation(next, draftDelegationPrefix(next, ["审阅 助手"]), true), task);
});

test("the composer recognizes only a leading complete target, including registered names with spaces", () => {
  assert.equal(draftDelegationPrefix("@Review.bot Team.bot\tcheck", ["Review", "Review.bot Team"]), "@Review.bot Team.bot");
  for (const text of ["> @小保安.bot check", " @小保安.bot check", "＠小保安.bot check", "@小保安.BOT check", "@小保安.botany"]) {
    assert.equal(draftDelegationPrefix(text, ["小保安"]), undefined, text);
  }
});

test("only a confirmed initial tool call renders a linked delegation receipt", () => {
  const item = { type: "tool_call", callId: "host-id", name: "paseo.bot_delegate", status: "completed", error: null,
    detail: { type: "unknown", input: { target: "@小保安.bot", task: "review" },
      output: { structuredContent: { status: "started", targetName: "小保安", agentId: "child" } } } };
  assert.deepEqual(delegationTimeline.transform({ item, phase: "complete" }),
    { items: [{ type: "plugin", kind: "bot-delegation-started", version: 1, data: { name: "小保安", agentId: "child" } }] });
  assert.equal(delegationTimeline.transform({ item, phase: "streaming" }), undefined);
  for (const detail of [
    { ...item.detail, input: { retryTaskId: "prior" } },
    { ...item.detail, output: { structuredContent: { status: "confirming", targetName: "小保安", agentId: "child" } } },
  ]) {
    assert.equal(delegationTimeline.transform({ item: { ...item, detail }, phase: "complete" }), undefined);
  }
});

test("native attachments synchronize only their Bot target and preserve the draft body", async () => {
  const { syncDelegationDraft } = await import("../shared/delegation.ts");
  const a = { id: "a", name: "小保安" };
  const b = { id: "b", name: "审阅 助手" };
  assert.deepEqual(syncDelegationDraft("Draft", undefined, [a]), { prompt: "@小保安.bot Draft", remove: [] });
  assert.deepEqual(syncDelegationDraft("@小保安.bot Draft", a, [a, b]),
    { prompt: "@审阅 助手.bot Draft", remove: ["a"] });
  assert.deepEqual(syncDelegationDraft("@审阅 助手.bot Draft", b, []), { prompt: "Draft", remove: [] });
  assert.deepEqual(syncDelegationDraft("@审阅 助手.bot Draft", undefined, [a]),
    { conflict: true, remove: ["a"] });
  assert.deepEqual(syncDelegationDraft("@小保安.bot Draft", undefined, [a]),
    { prompt: "@小保安.bot Draft", remove: [] });
});
