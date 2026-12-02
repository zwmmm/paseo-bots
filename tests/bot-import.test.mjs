import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { importBot } from "../server/bot-import.ts";
import { createSkills } from "../server/skills.ts";
import { createStore } from "../server/store.ts";

const link = "https://download.octop.cloud/octop/market/experts/demo/1.0.0/demo-1.0.0.zip";

async function setup(t, extra = {}, folder = "") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "paseo-bot-import-test-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, "data");
  const store = createStore(data, false);
  const source = join(root, "source");
  const files = {
    "manifest.json": JSON.stringify({ id: "demo", label: { zh: "示例助手", en: "Demo Bot" }, color: "#000000", prompt_files: ["USER.md"] }),
    "SOUL.md": "Role principles\n",
    "IDENTITY.md": "Role identity\n",
    "USER.md": "Private user profile",
    "skills/folder/SKILL.md": "---\nname: demo-skill\ndescription: Demo Skill\n---\nSkill body\n",
    "skills/folder/resources/file.txt": "Skill resource",
    "skills/folder/scripts/entry.sh": "#!/bin/sh\n# Fixture only\n",
    ...extra,
  };
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    const path = join(source, folder, name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, content);
    if (name.endsWith(".sh")) await chmod(path, 0o755);
  }
  const archive = join(root, "sample.zip");
  execFileSync("zip", ["-qr", archive, "."], { cwd: source });
  return { data, store, archive: await readFile(archive) };
}

test("rejects unsupported or invalid links before fetching or saving", async (t) => {
  const { store } = await setup(t);
  for (const [url, code] of [
    [link.replace(".cloud", ".cloud.example"), "BOT_IMPORT_UNSUPPORTED_SOURCE"],
    [link.replace("download.octop.cloud", "download.octop.cloud@example.org"), "BOT_IMPORT_UNSUPPORTED_SOURCE"],
    [link.replace("https:", "http:"), "BOT_IMPORT_INVALID_OCTOP_LINK"],
    [link.replace(".cloud", ".cloud:8080"), "BOT_IMPORT_INVALID_OCTOP_LINK"],
    [link.replace("https://", "https://user@"), "BOT_IMPORT_INVALID_OCTOP_LINK"],
    [link.replace("/experts/", "/files/"), "BOT_IMPORT_INVALID_OCTOP_LINK"],
    ["not a URL", "BOT_IMPORT_INVALID_LINK"],
  ]) {
    await assert.rejects(importBot(store, url, () => assert.fail("Unexpected download")), { message: code });
  }
  assert.deepEqual(await store.list(), []);
});

for (const folder of ["", "demo"]) {
  test(`imports the profile and private Skill tree from ${folder ? "a wrapped" : "a root"} package`, async (t) => {
    const { data, store, archive } = await setup(t, {}, folder);
    const bot = await importBot(store, link, (url, options) => {
      assert.equal(url.href, link);
      assert.equal(options.redirect, "error");
      return Promise.resolve(new Response(archive));
    });
    const expected = await store.create({ name: "Manual", role: "Manual role" });
    assert.deepEqual(bot, {
      ...expected, id: bot.id, name: "示例助手", role: "Role principles\n\n\nRole identity\n",
    });
    const workspace = store.workspace(bot.id);
    assert.deepEqual((await createSkills(workspace).list()).map(({ id, source, enabled }) => [id, source, enabled]),
      [["demo-skill", "local", true]]);
    assert.equal(await readFile(join(workspace, ".agents/skills/demo-skill/resources/file.txt"), "utf8"), "Skill resource");
    assert.equal((await stat(join(workspace, ".agents/skills/demo-skill/scripts/entry.sh"))).mode & 0o777, 0o700);
    for (const name of ["USER.md", "SOUL.md", "IDENTITY.md"]) {
      await assert.rejects(readFile(join(workspace, name)), { code: "ENOENT" });
    }
    assert.deepEqual(await store.get(bot.id), bot);
  });
}

test("download failures, oversized responses and invalid ZIPs leave no new Bot or Skill files", async (t) => {
  const { data, store, archive } = await setup(t, { "abcde.txt": "invalid path when renamed" });
  const existing = await store.create({ name: "Existing" });
  const oldFiles = await readdir(join(data, "bots")).catch(() => []);
  const traversal = Buffer.from(archive);
  for (let offset = traversal.indexOf("abcde.txt"); offset !== -1; offset = traversal.indexOf("abcde.txt", offset + 9)) {
    traversal.write("../ab.txt", offset);
  }
  for (const [response, error] of [
    [new Response(null, { status: 302, headers: { location: "https://example.org" } }), "BOT_IMPORT_DOWNLOAD_FAILED"],
    [new Response(archive, { headers: { "content-length": String(33 * 1024 * 1024) } }), "BOT_IMPORT_DOWNLOAD_FAILED"],
    [new Response("corrupt ZIP"), "BOT_IMPORT_INVALID_PACKAGE"],
    [new Response(traversal), "BOT_IMPORT_INVALID_PACKAGE"],
  ]) {
    await assert.rejects(importBot(store, link, async () => response), { message: error });
    assert.deepEqual(await store.list(), [existing]);
    assert.deepEqual(await readdir(join(data, "bots")).catch(() => []), oldFiles);
  }
});

test("rejects invalid and duplicate private skill IDs before creating a Bot", async (t) => {
  for (const name of ["Bad_ID", "demo-skill"]) {
    const { store, archive } = await setup(t, { "skills/other/SKILL.md": `---\nname: ${name}\n---\nBody` });
    await assert.rejects(importBot(store, link, async () => new Response(archive)), { message: "BOT_IMPORT_INVALID_PACKAGE" });
    assert.deepEqual(await store.list(), []);
  }
});

test("removes copied files when saving the Bot record fails", async (t) => {
  const { data, store, archive } = await setup(t);
  const existing = await store.create({ name: "Existing" });
  const oldDirectories = await readdir(join(data, "bots")).catch(() => []);
  await mkdir(join(data, "assistants.json.tmp"));
  await assert.rejects(importBot(store, link, async () => new Response(archive)), { message: "BOT_IMPORT_SAVE_FAILED" });
  assert.deepEqual(await store.list(), [existing]);
  assert.deepEqual(await readdir(join(data, "bots")).catch(() => []), oldDirectories);
});

test("rejects excessive implicit directory depth in an expert ZIP", async (t) => {
  const { store, archive } = await setup(t, { ["nested/".repeat(40) + "file.txt"]: "Nested resource" });
  await assert.rejects(importBot(store, link, async () => new Response(archive)), { message: "BOT_IMPORT_INVALID_PACKAGE" });
  assert.deepEqual(await store.list(), []);
});

test("an expired import cannot commit an already prepared workspace", async (t) => {
  const { data, store } = await setup(t);
  const existing = await store.create({ name: "Existing" });
  const before = await readdir(join(data, "bots")).catch(() => []);
  const deadline = new AbortController();
  await assert.rejects(store.create({ name: "Expired" }, {
    signal: deadline.signal,
    async prepare(workspace) {
      await mkdir(workspace, { recursive: true });
      await writeFile(join(workspace, "resource.txt"), "Staged resource");
      deadline.abort();
    },
  }), { name: "AbortError" });
  assert.deepEqual(await store.list(), [existing]);
  assert.deepEqual(await readdir(join(data, "bots")).catch(() => []), before);
});
