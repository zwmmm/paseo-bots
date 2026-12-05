import { defineRpc, PluginAttachmentSearchPayloadSchema } from "@getpaseo/plugin";
import { z } from "zod";

export const DELEGATION_BOT_KEY = "personal-assistants.delegated-bot-id";
export const DELEGATION_TASK_KEY = "personal-assistants.delegation-task-id";

export const DELEGATION_SELECTION_KEY = "personal-assistants.delegation-selection";
export const delegationSelection = z.object({ id: z.string(), name: z.string() });

export const DELEGATION_STARTED_KIND = "bot-delegation-started";
export const delegationStarted = z.object({ name: z.string(), agentId: z.string() });

export const BOT_DELEGATION_ATTACHMENT = "bot-delegation";
export const botDelegationSearch = defineRpc({
  name: "bot-delegation-targets",
  input: z.object({ query: z.string().max(256) }),
  output: PluginAttachmentSearchPayloadSchema,
});

export function delegationPrefix(name: string) {
  return "@" + name + ".bot";
}

export function draftDelegationPrefix(prompt: string, names: readonly string[]) {
  const registered = names.map(delegationPrefix)
    .filter((target) => prompt.startsWith(target) && (!prompt[target.length] || /\s/u.test(prompt[target.length])))
    .sort((a, b) => b.length - a.length);
  return registered[0] ?? /^@[^\r\n]+?\.bot(?=\s|$)/u.exec(prompt)?.[0];
}


export function changeDraftDelegation(prompt: string, prefix: string | undefined, selected: boolean, choice?: string) {
  const next = choice ? delegationPrefix(choice) : undefined;
  if (prefix === next) return prompt;
  if (prefix && !selected) return;
  const body = prefix ? prompt.slice(prefix.length).replace(/^[ \t]/, "") : prompt;
  return next ? next + " " + body : body;
}


type Selection = z.infer<typeof delegationSelection>;

export function syncDelegationDraft(prompt: string, previous: Selection | undefined, attachments: readonly Selection[]) {
  const next = attachments.at(-1);
  const prefix = draftDelegationPrefix(prompt, [previous?.name, next?.name].filter((name): name is string => Boolean(name)));
  const owned = Boolean(previous && prefix === delegationPrefix(previous.name));
  if (!next && !owned) return { prompt, remove: [] };
  const updated = changeDraftDelegation(prompt, prefix, owned, next?.name);
  if (updated === undefined) return { conflict: true, remove: attachments.filter(({ id }) => id !== previous?.id).map(({ id }) => id) };
  return { prompt: updated, remove: attachments.slice(0, -1).map(({ id }) => id) };
}
