import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const DELEGATION_BOT_KEY = "personal-assistants.delegated-bot-id";
export const DELEGATION_TASK_KEY = "personal-assistants.delegation-task-id";

export const DELEGATION_SELECTION_KEY = "personal-assistants.delegation-selection";
export const delegationSelection = z.object({ id: z.string(), name: z.string() });

export const DELEGATION_STARTED_KIND = "bot-delegation-started";
export const delegationStarted = z.object({ name: z.string(), agentId: z.string() });

export const botDelegationSearch = defineRpc({
  name: "bot-delegation-targets",
  input: z.object({ hostId: z.string(), ownerId: z.string().optional() }),
  output: z.object({ targets: z.array(z.object({
    id: z.string(), name: z.string(), note: z.string(), ambiguous: z.boolean(),
  })) }),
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
