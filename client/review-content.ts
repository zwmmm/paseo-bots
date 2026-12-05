import { diffLines } from "diff";
import type { BotAgentConfig } from "../shared/bots";

const agentErrorFields = {
  botAgentUnavailable: "provider",
  botProviderUnavailable: "provider",
  botModelUnavailable: "model",
  botThinkingUnavailable: "thinking",
  botModeUnavailable: "mode",
  botOptionsUnavailable: "options",
} as const;

export type AgentConfigError = keyof typeof agentErrorFields;

export function agentConfigErrorField(error: string) {
  return Object.hasOwn(agentErrorFields, error) ? agentErrorFields[error as AgentConfigError] : undefined;
}

export function changedAgentConfigError(error: string, before: BotAgentConfig | null | undefined,
  after: BotAgentConfig | null | undefined) {
  const field = agentConfigErrorField(error);
  if (!field) return false;
  if (before?.provider !== after?.provider) return true;
  switch (field) {
    case "provider": return false;
    case "model": return before?.model !== after?.model;
    case "thinking": return before?.model !== after?.model || before?.thinkingOptionId !== after?.thinkingOptionId;
    case "mode": return before?.modeId !== after?.modeId;
    case "options": return before?.model !== after?.model || before?.thinkingOptionId !== after?.thinkingOptionId ||
      before?.modeId !== after?.modeId || JSON.stringify(before?.options) !== JSON.stringify(after?.options);
  }
}

type DiffRow = {
  kind: "context" | "add" | "remove";
  before: number | null;
  after: number | null;
  text: string;
} | { kind: "gap" };

const contextLines = 3;

export function textDiff(before: string, after: string): DiffRow[] {
  if (before === after) return [];
  const changes = diffLines(before, after, { timeout: 100 }) ?? [
    { removed: true, added: false, value: before },
    { removed: false, added: true, value: after },
  ];
  const rows: DiffRow[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const [index, { value, added, removed }] of changes.entries()) {
    if (!value) continue;
    const lines = value.replace(/\r?\n$/, "").split(/\r?\n/);
    if (added || removed) {
      for (const text of lines) rows.push({
        kind: added ? "add" : "remove", before: added ? null : oldLine++, after: removed ? null : newLine++, text,
      });
      continue;
    }
    const head = index > 0 ? Math.min(contextLines, lines.length) : 0;
    const tail = index < changes.length - 1 ? Math.max(head, lines.length - contextLines) : lines.length;
    function appendContext(start: number, end: number) {
      for (let offset = start; offset < end; offset++) rows.push({
        kind: "context", before: oldLine + offset, after: newLine + offset, text: lines[offset],
      });
    }
    appendContext(0, head);
    if (tail > head) rows.push({ kind: "gap" });
    appendContext(tail, lines.length);
    oldLine += lines.length;
    newLine += lines.length;
  }
  return rows;
}
