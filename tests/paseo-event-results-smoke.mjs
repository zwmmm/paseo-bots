import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPaseoApi } from "@getpaseo/client";
import { createHostClient } from "@getpaseo/client/node";

const home = process.env.PASEO_HOME;
assert.ok(home?.includes("/paseo-bot-event-smoke."), "Use the isolated event-task test home");
const cli = (...args) => execFileSync("paseo", [...args, "--home", home], { encoding: "utf8" });
const { listen } = JSON.parse(cli("daemon", "status", "--json"));
assert.match(listen, /^127\.0\.0\.1:\d+$/);
const client = createHostClient(listen, {
  clientId: randomUUID(), clientType: "cli", reconnect: { enabled: false },
  localCredential: async () => (await readFile(join(home, "local-credential"), "utf8")).trim(),
});
const paseo = createPaseoApi(client);
const call = async (input) => {
  const result = await client.invokePluginRpc("personal-assistants", "assistants", input);
  assert.equal(result.error, undefined);
  return result;
};

try {
  await client.connect();
  const agent = { provider: "eventfixture", model: "fixture-b", modeId: "ask" };
  const { bot } = await call({ op: "create", profile: { name: "事件通知验收", memoryEnabled: false, agentConfig: agent } });
  const chat = paseo.agents.ref((await call({ op: "open", id: bot.id })).agent.id);
  const tasks = (change) => call({ op: "tasks", id: bot.id, change });
  const create = async (prompt) => (await tasks({ action: "create_event_task", task: {
    trigger: { source: "webhook", event: "request" }, prompt, agent,
  } })).savedEventTask;
  async function run(task, { reload = false } = {}) {
    const { eventConnection: { url, secret } } = await tasks({ action: "event_connection", id: task.id });
    assert.match(url, /^http:\/\/127\.0\.0\.1:/);
    const headers = { Authorization: "Bearer " + secret, "Idempotency-Key": "demo" };
    assert.equal((await fetch(url, { method: "POST", headers })).status, 202);
    assert.equal((await fetch(url, { method: "POST", headers })).status, 204);
    if (reload) cli("plugin", "reload", "personal-assistants");
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const page = await chat.timeline.refetch({ direction: "tail", limit: 100, projection: "canonical" });
      assert.equal(page.error, null);
      const receipts = page.entries.map(({ item }) => item).filter((item) =>
        item.type === "plugin" && item.kind === "bot-schedule-result" && item.data.eventTaskId === task.id);
      if (receipts.length) {
        assert.equal(receipts.length, 1);
        console.log(task.prompt, JSON.stringify(receipts[0].data));
        return receipts[0].data;
      }
      await delay(300);
    }
    assert.fail("Missing receipt in original Bot chat for " + task.prompt);
  }

  const success = await run(await create("fixture markdown"), { reload: true });
  assert.equal(success.state, "completed");
  assert.ok(success.runAgentId);
  const runner = paseo.agents.ref(success.runAgentId);
  const raw = await runner.timeline.refetch({ direction: "tail", limit: 25, projection: "canonical" });
  const messages = raw.entries.filter(({ item }) => item.type === "assistant_message").map(({ item }) => item.text);
  assert.ok(messages.includes("Checking the input"));
  assert.ok(messages.includes("Preparing the summary"));

  const failure = await run(await create("fixture failure"));
  assert.equal(failure.state, "failed");
  assert.ok(failure.runAgentId);
  const permission = await run(await create("fixture permission"));
  assert.deepEqual([permission.state, permission.permissionStopped, permission.text], ["permission", true, ""]);

  const unavailable = await create("fixture unavailable");
  // Simulate a saved model that disappeared from the catalog after validation.
  const file = join(home, "plugin-data", "personal-assistants", "event-tasks.json");
  const stored = JSON.parse(await readFile(file, "utf8"));
  stored.tasks.find(({ id }) => id === unavailable.id).agent.model = "fixture-removed-model";
  await writeFile(file + ".fixture", JSON.stringify(stored), { mode: 0o600 });
  await rename(file + ".fixture", file);
  const blocked = await run(unavailable);
  assert.deepEqual([blocked.state, blocked.eventConfigUnavailable, blocked.runAgentId, blocked.text],
    ["failed", true, undefined, ""]);

  assert.equal(success.text, "## Demo summary\n\nThe input is ready.\n\n- First result\n- Second result");
  assert.equal(failure.text, "Controlled runner failure");
  const page = await chat.timeline.refetch({ direction: "tail", limit: 100, projection: "canonical" });
  assert.equal(page.error, null);
  assert.equal(page.entries.filter(({ item }) => item.type === "plugin" && item.kind === "bot-schedule-result").length, 4);
  console.log("PASS 四种 webhook 通知各写入原 Bot 会话一次，接受成功事件后重载插件，保留完整最终 Markdown 与实际错误");
} finally {
  await client.close();
}
