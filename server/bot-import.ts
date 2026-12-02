import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addAbortSignal } from "node:stream";
import { crc32 } from "node:zlib";
import { fromBufferPromise, type Entry } from "yauzl";
import { z } from "zod";
import { profile, skillId } from "../shared/bots.ts";
import { createSkills, readLocalSkill } from "./skills.ts";
import type { createStore } from "./store.ts";

const MIB = 1024 * 1024;
const MAX_DOWNLOAD = 32 * MIB;
const MAX_EXPANDED = 64 * MIB;
const MAX_ENTRIES = 2000;
const MAX_PATH_LENGTH = 1024;
const MAX_PATH_DEPTH = 32;
const SPECIAL_DOS_ATTRIBUTES = 0x08 | 0x40 | 0x400;
const SAVE_FAILED = "BOT_IMPORT_SAVE_FAILED";
const openBotOrigin = "https://openbot.run";
const openBotPath = /^\/marketplace\/agents\/([A-Za-z0-9][\w-]{0,159})\/?$/;
const openBotId = z.string().regex(/^[a-z\d][\w-]{0,159}$/i);
const openBotListing = z.object({
  name: z.string().max(80).refine((name) => profile.shape.name.safeParse(name).success),
  description: z.string().max(16_000),
  skills: z.array(z.object({ skillId: openBotId, versionId: openBotId, slug: skillId.optional() })).max(MAX_ENTRIES),
});
const octopPath = /^\/octop\/market\/experts\/([a-z\d][\w.-]{0,80})\/([a-z\d][\w.-]*)\/([a-z\d][\w.-]*)\.zip$/i;

export const botImportErrors = [
  "BOT_IMPORT_INVALID_LINK", "BOT_IMPORT_UNSUPPORTED_SOURCE", "BOT_IMPORT_INVALID_OCTOP_LINK",
  "BOT_IMPORT_INVALID_OPENBOT_LINK", "BOT_IMPORT_DOWNLOAD_FAILED", "BOT_IMPORT_INVALID_PACKAGE", SAVE_FAILED,
] as const;

function importBudget() {
  return { download: MAX_DOWNLOAD, expanded: MAX_EXPANDED, entries: MAX_ENTRIES };
}
type ImportBudget = ReturnType<typeof importBudget>;

async function download(url: URL, request: typeof fetch, signal: AbortSignal, budget: ImportBudget) {
  try {
    const response = await request(url, {
      redirect: "error", signal: signal as RequestInit["signal"],
    });
    if (!response.ok || response.redirected || !response.body ||
        (response.url && response.url !== url.href) ||
        Number(response.headers.get("content-length")) > budget.download) {
      await response.body?.cancel();
      throw new Error();
    }
    const reader = response.body.getReader();
    try {
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          budget.download -= size;
          return Buffer.concat(chunks, size);
        }
        size += value.length;
        if (size > budget.download) throw new Error();
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  } catch {
    throw new Error("BOT_IMPORT_DOWNLOAD_FAILED");
  }
}

type Member = { path: string; directory: boolean; explicit: boolean };

function addMember(paths: Map<string, Member>, entry: Entry, limit: number) {
  const directory = entry.fileName.endsWith("/");
  const path = directory ? entry.fileName.slice(0, -1) : entry.fileName;
  const type = (entry.externalFileAttributes >>> 16) & 0o170000;
  if (path.length > MAX_PATH_LENGTH) throw new Error();
  const parts = path.split("/");
  if (parts.length > MAX_PATH_DEPTH || (type && type !== (directory ? 0o040000 : 0o100000)) ||
      (entry.externalFileAttributes & SPECIAL_DOS_ATTRIBUTES) ||
      (!directory && (entry.externalFileAttributes & 0x10)) ||
      (directory && entry.uncompressedSize !== 0) ||
      entry.isEncrypted() || !entry.canDecodeFileData() ||
      parts.some((part) => !part || part === "." || part === ".." || /[. ]$|[<>:"\\|?*\u0000-\u001f]/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error();
  }
  let current = "";
  for (const [index, part] of parts.entries()) {
    current += (current ? "/" : "") + part;
    const key = current.normalize("NFC").toLowerCase();
    const explicit = index === parts.length - 1;
    const isDirectory = !explicit || directory;
    const previous = paths.get(key);
    if (!previous && paths.size === limit) throw new Error();
    if (previous && (previous.path !== current || previous.directory !== isDirectory || (explicit && previous.explicit))) {
      throw new Error();
    }
    paths.set(key, { path: current, directory: isDirectory, explicit: explicit || Boolean(previous?.explicit) });
  }
  return { path, directory };
}

async function readArchive<T>(archive: Buffer, signal: AbortSignal, budget: ImportBudget,
  readPackage: (paths: Map<string, Member>, text: (path: string) => Promise<string | undefined>,
    copy: (prefix: string, target: string) => Promise<void>) => Promise<T>,
) {
  const zip = await fromBufferPromise(archive, { strictFileNames: true, autoClose: false });
  try {
    if (zip.entryCount > budget.entries) throw new Error();
    const paths = new Map<string, Member>();
    const files = new Map<string, Entry>();
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted();
      budget.expanded -= entry.uncompressedSize;
      if (budget.expanded < 0 || (entry.uncompressedSize > MIB && entry.uncompressedSize > entry.compressedSize * 100)) {
        throw new Error();
      }
      const { path, directory } = addMember(paths, entry, budget.entries);
      if (!directory) files.set(path, entry);
    }
    budget.entries -= paths.size;
    async function read(name: string) {
      signal.throwIfAborted();
      const entry = files.get(name);
      if (!entry) return undefined;
      const stream = addAbortSignal(signal, await zip.openReadStreamPromise(entry));
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      const data = Buffer.concat(chunks, entry.uncompressedSize);
      if (crc32(data) !== entry.crc32) throw new Error();
      return data;
    }
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    async function text(name: string) {
      const data = await read(name);
      return data === undefined ? undefined : utf8.decode(data);
    }

    async function copy(prefix: string, destination: string) {
      for (const member of paths.values()) {
        if (!member.path.startsWith(prefix)) continue;
        signal.throwIfAborted();
        const target = join(destination, member.path.slice(prefix.length));
        const entry = files.get(member.path);
        const data = entry && await read(member.path);
        try {
          await mkdir(member.directory ? target : dirname(target), { recursive: true, mode: 0o700 });
          if (entry && data) {
            const mode = 0o600 | ((entry.externalFileAttributes >>> 16) & 0o100);
            await writeFile(target, data, { flag: "wx", mode, signal });
          }
        } catch (error) {
          signal.throwIfAborted();
          throw new Error(SAVE_FAILED, { cause: error });
        }
      }
    }
    return await readPackage(paths, text, copy);
  } finally {
    zip.close();
  }
}

type ImportedBot = {
  name: string; role: string;
  skills: { path: string; skill: NonNullable<ReturnType<typeof readLocalSkill>> }[];
};

function archivePrefix(paths: Map<string, Member>, marker: string) {
  const rootMarker = paths.get(marker.toLowerCase());
  if (rootMarker?.path === marker && !rootMarker.directory) return "";
  const root = new Set([...paths.values()].map(({ path }) => path.split("/")[0]));
  if (root.size > 1) throw new Error();
  const [folder] = root;
  return folder ? folder + "/" : "";
}

async function readOctop(archive: Buffer, expertId: string, source: string, signal: AbortSignal, budget: ImportBudget) {
  return readArchive(archive, signal, budget, async (paths, text, copy) => {
    const prefix = archivePrefix(paths, "manifest.json");
    const manifest = JSON.parse((await text(prefix + "manifest.json")) ?? "null");
    if (typeof manifest?.id !== "string" || manifest.id.trim() !== expertId) throw new Error();
    const names = typeof manifest.label === "string" ? [manifest.label] : [manifest.label?.zh, manifest.label?.en];
    const name = [...names, expertId].map((value) => profile.shape.name.safeParse(value)).find(({ success }) => success)?.data;
    const role = [await text(prefix + "SOUL.md"), await text(prefix + "IDENTITY.md")].filter((value) => value !== undefined && value !== "").join("\n\n");
    if (!name || role.length > 16_000) throw new Error();

    const skillRoot = prefix + "skills/";
    const directories = [...paths.values()].filter(({ path, directory }) =>
      directory && path.startsWith(skillRoot) && !path.slice(skillRoot.length).includes("/"));
    const skills: ImportedBot["skills"] = [];
    const ids = new Set<string>();
    for (const directory of directories) {
      const path = directory.path.slice(prefix.length);
      const markdown = await text(directory.path + "/SKILL.md");
      const skill = markdown === undefined ? null : readLocalSkill(markdown);
      if (!skill || ids.has(skill.id)) throw new Error();
      ids.add(skill.id);
      const target = join(source, path);
      await copy(directory.path + "/", target);
      skills.push({ path: target, skill });
    }
    return { name, role, skills };
  });
}

async function preparePackage<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && error.message === SAVE_FAILED) throw error;
    throw new Error("BOT_IMPORT_INVALID_PACKAGE", { cause: error });
  }
}

async function createFromMarket(store: ReturnType<typeof createStore>, deadline: AbortSignal,
  prepare: (source: string) => Promise<ImportedBot>,
) {
  const source = await mkdtemp(join(tmpdir(), "paseo-bot-import-")).catch((error) => {
    throw new Error(SAVE_FAILED, { cause: error });
  });
  try {
    const { name, role, skills } = await prepare(source);
    try {
      return await store.create({ name, role }, {
        signal: deadline,
        async prepare(workspace) {
          if (skills.length) await createSkills(workspace).copyImported(skills);
          await rm(source, { recursive: true, force: true });
        },
      });
    } catch (error) {
      throw new Error(SAVE_FAILED, { cause: error });
    }
  } finally {
    await rm(source, { recursive: true, force: true });
  }
}

async function importOctop(store: ReturnType<typeof createStore>, url: URL, request: typeof fetch) {
  const path = octopPath.exec(url.pathname);
  if (!path || url.protocol !== "https:" || url.username || url.password || url.port || url.hash) {
    throw new Error("BOT_IMPORT_INVALID_OCTOP_LINK");
  }
  // Leave room for the host to deliver the result before its 30-second RPC deadline.
  const deadline = AbortSignal.timeout(24_000);
  const budget = importBudget();
  const archive = await download(url, request, deadline, budget);
  return createFromMarket(store, deadline, (source) => {
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(15_000)]);
    return preparePackage(() => readOctop(archive, path[1], source, signal, budget));
  });
}

async function importOpenBot(store: ReturnType<typeof createStore>, url: URL, request: typeof fetch, input: string) {
  const [, authority, rawPath] = /^https:\/\/([^/?#]+)(\/[^?#]*)$/i.exec(input) ?? [];
  const match = rawPath && openBotPath.exec(rawPath);
  if (!match || authority?.toLowerCase() !== url.hostname || url.pathname !== rawPath || url.origin !== openBotOrigin) {
    throw new Error("BOT_IMPORT_INVALID_OPENBOT_LINK");
  }
  const deadline = AbortSignal.timeout(24_000);
  const budget = importBudget();
  const listing = await download(new URL(`/v1/marketplace/agents/${match[1]}/listing`, openBotOrigin), request, deadline, budget);
  const { name, description, skills: references } = await preparePackage(async () =>
    openBotListing.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(listing))));

  return createFromMarket(store, deadline, async (source) => {
    const skills: ImportedBot["skills"] = [];
    const ids = new Set<string>();
    for (const [index, ref] of references.entries()) {
      const endpoint = new URL(`/v1/skills/${ref.skillId}/versions/${ref.versionId}/content`, openBotOrigin);
      const archive = await download(endpoint, request, deadline, budget);
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(15_000)]);
      const destination = join(source, String(index));
      const skill = await preparePackage(() => readArchive(archive, signal, budget, async (paths, text, copy) => {
        const prefix = archivePrefix(paths, "SKILL.md");
        const markdown = await text(prefix + "SKILL.md");
        if (markdown === undefined) throw new Error();
        const skill = ref.slug ? readLocalSkill(markdown, ref.slug)
          : readLocalSkill(markdown) ?? readLocalSkill(markdown, ref.skillId);
        if (!skill || ids.has(skill.id)) throw new Error();
        await copy(prefix, destination);
        return skill;
      }));
      ids.add(skill.id);
      skills.push({ path: destination, skill });
    }
    return { name, role: description, skills };
  });
}

const sources = new Map([
  ["openbot.run", importOpenBot],
  ["download.octop.cloud", importOctop],
]);

export async function importBot(store: ReturnType<typeof createStore>, link: string, request = fetch) {
  const input = link.trim();
  let url: URL;
  try {
    if (input.length > 2048 || /[\\\u0000-\u001f]/.test(input)) throw new Error();
    url = new URL(input);
    if (!url.hostname) throw new Error();
  } catch {
    throw new Error("BOT_IMPORT_INVALID_LINK");
  }
  const source = sources.get(url.hostname);
  if (!source) throw new Error("BOT_IMPORT_UNSUPPORTED_SOURCE");
  return source(store, url, request, input);
}
