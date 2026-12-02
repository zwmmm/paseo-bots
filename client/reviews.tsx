import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, View, useWindowDimensions } from "react-native";
import { type PluginClientContext, type PluginTimelineItemProps, useTranslation } from "@getpaseo/plugin/client";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { reviewChanges, reviewRpc, type Profile, type ReviewDraft, type ReviewRow, type ReviewScope } from "../shared/bots";
import { BotProfileFields } from "./bot-profile-fields";
import { assistantErrorKey, useAssistantData } from "./data";
import { ReviewPanel, reviewLabels } from "./review-panel";
import { messages } from "./strings";
import { ModalText, UiMetrics, type Theme } from "./ui";
import { observeChatViewport } from "./web";

type Resolve = "confirm" | "discard" | "retry";
type RowProps = PluginTimelineItemProps<ReviewRow>;
const rowLabels = {
  pending: "reviewPending", confirmed: "reviewConfirmed", queued: "reviewQueued", discarded: "reviewDiscarded", replaced: "reviewReplaced",
} as const;

export function installReviews(client: PluginClientContext, cache: QueryClient) {
  let scopes: Map<string, ReviewScope> | null = null;
  const submitting = new Set<string>();
  const lists = new WeakMap<ReviewScope, ReturnType<typeof load>>();
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const getScopes = () => scopes;

  function emit() {
    for (const listener of listeners) listener();
  }

  function load({ botId, agentId }: ReviewScope) {
    return client.rpc(reviewRpc, { botId, agentId, op: "list" });
  }

  function loadDrafts(scope: ReviewScope) {
    const pending = lists.get(scope);
    if (pending) return pending;
    const request = load(scope).finally(() => lists.delete(scope));
    lists.set(scope, request);
    return request;
  }

  async function submit(agentId: string, id: string, run: () => Promise<void>) {
    if (submitting.has(agentId) || !scopes?.get(agentId)?.draftIds.includes(id)) return;
    submitting.add(agentId);
    emit();
    try {
      await run();
    } finally {
      submitting.delete(agentId);
      emit();
    }
  }

  const stop = client.subscribe(reviewChanges, {}, ({ scopes: next }) => {
    scopes = new Map(next.map((scope) => [scope.agentId, scope]));
    emit();
  });
  void stop.ready.catch(() => undefined);

  function Timeline({ item: { data }, agentId, theme, layout, host }: RowProps) {
    const { t } = useTranslation(messages);
    const scope = useSyncExternalStore(subscribe, () => scopes?.get(agentId));
    const ready = useSyncExternalStore(subscribe, () => scopes !== null);
    const locked = useSyncExternalStore(subscribe, () => submitting.has(agentId));
    const available = data.state === "pending" && scope?.draftIds.includes(data.id);
    const status = ready && data.state === "pending" && !available ? "reviewExpired"
      : data.state === "confirmed" && data.hubAction ? (data.hubAction === "bind" ? "hubBound" : "hubUnbound")
      : rowLabels[data.state];
    return <UiMetrics compact={layout.compact || layout.platform !== "web"}>
      <QueryClientProvider client={cache}>
        <ReviewCard key={agentId + "/" + data.id} {...{ data, theme, host }}
          scope={available ? scope : undefined} locked={locked}
          status={t(status)}
          client={client} loadDrafts={loadDrafts} submit={(run) => submit(agentId, data.id, run)} />
      </QueryClientProvider>
    </UiMetrics>;
  }

  return { Timeline, useScopes: () => useSyncExternalStore(subscribe, getScopes), dispose() {
    stop();
    scopes = null;
    submitting.clear();
    listeners.clear();
  } };
}

function ReviewCard({ client, data: row, scope, theme, host, status, locked, loadDrafts, submit }: {
  client: PluginClientContext; data: ReviewRow; scope?: ReviewScope; theme: Theme; host: RowProps["host"];
  status: string; locked: boolean;
  loadDrafts(scope: ReviewScope): Promise<{ drafts: ReviewDraft[]; error?: string }>;
  submit(run: () => Promise<void>): Promise<void>;
}) {
  const data = useAssistantData();
  const { t } = data;
  const { height } = useWindowDimensions();
  const card = useRef<View>(null);
  const [viewport, setViewport] = useState<number>();
  useEffect(() => observeChatViewport(card.current, setViewport), []);
  const maxHeight = Math.floor((Platform.OS === "web" ? viewport ?? height : height) * 0.85);
  const { id } = row;
  const [draft, setDraft] = useState<ReviewDraft>();
  const [edited, setEdited] = useState<Profile>();
  const [selectedTasks, setSelectedTasks] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<"" | "incomplete" | "reviewExpired" | ReturnType<typeof assistantErrorKey>>("");
  const [pending, setPending] = useState<Resolve | null>(null);
  const [retryingTask, setRetryingTask] = useState<number>();
  const active = scope && draft;
  const profile = active?.kind === "bot.create" && !active.created ? edited ?? active.after : undefined;

  useEffect(() => {
    if (!scope) return;
    let mounted = true;
    setLoading(true);
    setLoadFailed(false);
    void loadDrafts(scope).then((result) => {
      if (!mounted) return;
      const next = result.drafts.find((item) => item.id === id);
      setDraft(next);
      setLoadFailed(Boolean(result.error && result.error !== "AGENT_NOT_FOUND"));
      if (next) setError((current) => current === "reviewExpired" ? "" : current);
      else if (!result.error || result.error === "AGENT_NOT_FOUND") setError("reviewExpired");
    }).catch(() => { if (mounted) setLoadFailed(true); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [scope, id, loadDrafts, attempt]);

  async function resolve(op: Resolve, taskIndex?: number) {
    if (!scope || !active || loading || loadFailed || error === "reviewExpired") return;
    if (op === "confirm" && profile && !profile.name.trim()) return setError("incomplete");
    const { botId, agentId } = scope;
    await submit(async () => {
      setPending(op);
      setRetryingTask(taskIndex);
      setError("");
      try {
        const result = await client.rpc(reviewRpc, op === "retry" ? { botId, agentId, op, id, taskIndex: taskIndex! }
          : op === "confirm" ? { botId, agentId, op, id, selectedTasks, profile } : { botId, agentId, op, id });
        if (result.error) setError(result.error === "REVIEW_NOT_FOUND" ? "reviewExpired" : assistantErrorKey(result.error));
        else setDraft(result.drafts.find((item) => item.id === id));
      } catch {
        // The server may have applied the operation before the connection dropped.
        setError("failed");
        setAttempt((count) => count + 1);
      } finally {
        setPending(null);
        setRetryingTask(undefined);
      }
    });
  }

  const title = active?.kind === "bot.create" && active.created ? t("reviewBotCreated") :
    active ? t(reviewLabels(active).title) : undefined;
  return <View ref={card} testID="paseo-bots-review-card" style={{
    maxHeight, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, backgroundColor: theme.colors.surface1,
  }}>
    <View testID="paseo-bots-review-header" style={{ gap: 4, padding: 12 }} accessibilityLiveRegion="polite">
      <ModalText theme={theme} strong numberOfLines={2}>{row.name || title || t("reviewOpen")}</ModalText>
      <ModalText theme={theme} muted size="caption">{[title, error === "reviewExpired" && scope ? t("reviewExpired") : status]
        .filter(Boolean).join(" · ")}</ModalText>
    </View>
    {scope && <ReviewPanel draft={active} {...{ theme, t, pending, selectedTasks, retryingTask }}
      loading={loading && !active} disabled={locked || loading || loadFailed || error === "reviewExpired"}
      changed={row.conflict} error={loadFailed ? t("failed") : error && error !== "reviewExpired" ? t(error) : ""}
      profileFields={profile && <BotProfileFields {...{ theme, data, profile }} hostId={host.id}
        hostField={<ModalText theme={theme}>{host.label || host.id}</ModalText>}
        pending={locked || loading} onChange={(fields) => setEdited((current) => ({ ...(current ?? profile), ...fields }))} />}
      onResolve={(op) => void resolve(op)}
      onTaskSelection={(index, selected) => setSelectedTasks((current) =>
        selected ? [...new Set([...current, index])] : current.filter((item) => item !== index))}
      onRetryTask={(index) => void resolve("retry", index)}
      onRetry={loadFailed ? () => setAttempt((count) => count + 1) : undefined} />}
  </View>;
}
