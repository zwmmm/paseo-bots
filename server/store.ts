import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Bot, Profile } from "../shared/bots";
import { syncMentions } from "./bot-mentions.ts";
import { createSerialQueue } from "./serial-queue.ts";

export type Assistant = Omit<Bot, "running" | "waiting"> & {
  history: string[];
  scheduleIds?: string[];
  memories?: unknown[];
};

const initial: Profile = { name: "Ally", role: "", portrait: "square", color: "#89D3AE" };
type StoredPortrait = Profile["portrait"] | "sprout" | "pebble" | "capsule";

function currentPortrait(portrait: StoredPortrait): Profile["portrait"] {
  switch (portrait) {
    case "sprout": return "bun";
    case "pebble": return "riverStone";
    case "capsule": return "pudding";
    default: return portrait;
  }
}

export function newProfile(profile: Pick<Profile, "name"> & Partial<Profile>): Profile {
  return { ...initial, portrait: "bean", ...profile };
}

function defaultBots(): Assistant[] {
  return [{ ...initial, memoryEnabled: true, id: "primary", primary: true, agentId: null, history: [] }];
}

export function createStore(root: string, seedOnRead = true) {
  const file = join(root, "assistants.json");
  const serialized = createSerialQueue();
  async function save(bots: Assistant[], signal?: AbortSignal) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const draft = file + ".tmp";
    try {
      await writeFile(draft, JSON.stringify(bots, null, 2), { mode: 0o600, signal });
      signal?.throwIfAborted();
      await rename(draft, file);
    } finally {
      await rm(draft, { force: true }).catch(() => {});
    }
  }
  async function readSaved(): Promise<Assistant[] | null> {
    try {
      const stored = JSON.parse(await readFile(file, "utf8")) as (Omit<Assistant, "portrait"> & { portrait: StoredPortrait })[];
      return stored.map((bot) => ({ ...bot, portrait: currentPortrait(bot.portrait), memoryEnabled: bot.memoryEnabled ?? true }));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return null;
    }
  }
  async function read(): Promise<Assistant[]> {
    const saved = await readSaved();
    if (saved || !seedOnRead) return saved ?? [];
    const bots = defaultBots();
    await save(bots);
    return bots;
  }
  function find(bots: Assistant[], id: string) {
    const bot = bots.find((item) => item.id === id);
    if (!bot) throw new Error("ASSISTANT_NOT_FOUND");
    return bot;
  }
  const workspace = (id: string) => join(root, "bots", id, "workspace");
  async function sync(bots: Assistant[], removed?: string) {
    await syncMentions(workspace, bots, removed).catch((error) => console.warn("Could not sync Bot mentions:", error));
  }
  function mutate<T>(work: (bots: Assistant[]) => Promise<T> | T, mentions = false, removed?: string) {
    return serialized(async () => {
      const bots = await read();
      const result = await work(bots);
      if (result !== false) {
        await save(bots);
        if (mentions) await sync(bots, removed);
      }
      return result;
    });
  }
  return {
    snapshot: () => serialized(readSaved),
    initialize: (seedDefault: boolean) => serialized(async () => {
      if (await readSaved()) return;
      await save(seedDefault ? defaultBots() : []);
    }),
    list: () => serialized(read),
    get: (id: string) => serialized(async () => find(await read(), id)),
    workspace,
    syncMentions: () => serialized(async () => sync(await read())),
    create: (
      profile: Pick<Profile, "name"> & Partial<Profile> & { memoryEnabled?: boolean },
      { prepare, signal }: { prepare?: (workspace: string) => Promise<void>; signal?: AbortSignal } = {},
    ) => serialized(async () => {
      signal?.throwIfAborted();
      const bots = await read();
      const bot: Assistant = { ...newProfile(profile),
        memoryEnabled: profile.memoryEnabled ?? true, id: randomUUID(), primary: false, agentId: null, history: [] };
      try {
        await prepare?.(workspace(bot.id));
        signal?.throwIfAborted();
        bots.push(bot);
        await save(bots, signal);
      } catch (error) {
        if (prepare) await rm(dirname(workspace(bot.id)), { recursive: true, force: true });
        throw error;
      }
      await sync(bots);
      return bot;
    }),
    update: (id: string, profile: Partial<Profile> & { memoryEnabled?: boolean }) => mutate((bots) => Object.assign(find(bots, id), profile), profile.name !== undefined),
    remove: (id: string) => mutate((bots) => {
      const bot = find(bots, id);
      bots.splice(bots.indexOf(bot), 1);
      return bot;
    }, true, id),
    bind: (id: string, agentId: string) => mutate((bots) => {
      const bot = find(bots, id);
      if (bot.agentId && bot.agentId !== agentId) {
        bot.history.unshift(bot.agentId);
        delete bot.unread;
      }
      bot.agentId = agentId;
      return bot;
    }),
    setSchedule: (id: string, scheduleId: string, owned: boolean) => mutate((bots) => {
      const bot = find(bots, id);
      const ids = bot.scheduleIds ?? [];
      if (ids.includes(scheduleId) === owned) return false;
      bot.scheduleIds = owned ? [...ids, scheduleId] : ids.filter((value) => value !== scheduleId);
      return true;
    }),
    recordResult: (id: string, agentId: string, failed: boolean, permission?: true) => mutate((bots) => {
      const bot = bots.find((item) => item.id === id);
      if (!bot || bot.history.includes(agentId)) return false;
      bot.unread = { id: randomUUID(), failed, agentId, ...(permission && { permission }) };
      return true;
    }),
    markViewed: (id: string, agentId: string, resultId: string) => mutate((bots) => {
      const bot = find(bots, id);
      if (!bot.unread || (bot.unread.agentId ?? bot.agentId) !== agentId || bot.unread.id !== resultId) return false;
      delete bot.unread;
      return true;
    }),
  };
}
