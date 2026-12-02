import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, Animated, Easing, Modal, Platform, View, useWindowDimensions } from "react-native";
import { type PluginButtonIconProps, type PluginClientContext, type PluginTimelineItemProps, useComposers, useTranslation } from "@getpaseo/plugin/client";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { Icon } from "@getpaseo/plugin/client/ui";
import { reviewChanges, reviewRpc, type Profile, type ReviewDraft, type ReviewRow, type ReviewScope } from "../shared/bots";
import { BotProfileFields } from "./bot-profile-fields";
import { assistantErrorKey, useAssistantData } from "./data";
import { ReviewPanel } from "./review-panel";
import { reviewPosition, type ReviewAnchor } from "./review-position";
import { messages } from "./strings";
import { Button, ModalText, row, UiMetrics, type Theme } from "./ui";
import { allowReviewReopen, hideReviewAboveChat, readComposerAnchor, setReviewModalInert, showReviewAboveChat, webMotionPreference } from "./web";

type Selection = { agentId: string; id: string; changed?: boolean; draft?: ReviewDraft };
type Preview = { active: Selection; closing: boolean };
type Resolve = "confirm" | "discard" | "retry";
const reviewIcon = "FilePenLine";
const rowLabels = {
  pending: "reviewPending", confirmed: "reviewConfirmed", queued: "reviewQueued", discarded: "reviewDiscarded", replaced: "reviewReplaced",
} as const;

export function installReviews(client: PluginClientContext, cache: QueryClient) {
  let scopes: Map<string, ReviewScope> | null = null;
  let preview: Preview | null = null;
  let confirming: Selection | null = null;
  let mountedOverlay: symbol | null = null;
  const pills = new Map<string, { workspaceId: string; remove(): void }>();
  const listeners = new Set<() => void>();

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const getPreview = () => preview;
  const getScopes = () => scopes;

  function emit() {
    for (const listener of listeners) listener();
  }

  function updatePreview(next: Selection | null) {
    if (next) preview = { active: next, closing: false };
    else if (preview && !preview.closing) preview = { active: preview.active, closing: true };
  }

  function select(next: Selection | null) {
    updatePreview(next);
    emit();
  }

  function retire(expected: Preview) {
    if (preview !== expected) return;
    preview = null;
    syncPills();
    emit();
  }

  function open(agentId: string, id: string) {
    if (scopes?.get(agentId)?.draftIds.includes(id)) select({ agentId, id });
  }

  function addPill(scope: ReviewScope) {
    const { agentId, workspaceId, botId } = scope;
    function openLatest() {
      const latest = scopes?.get(agentId)?.draftIds.at(-1);
      if (latest) open(agentId, latest);
    }
    function mountOverlay() {
      const owner = Symbol();
      mountedOverlay = owner;
      return () => queueMicrotask(() => {
        if (mountedOverlay !== owner) return;
        mountedOverlay = null;
        if (preview?.active.agentId === agentId) retire(preview);
      });
    }
    function ReviewIcon(props: PluginButtonIconProps) {
      const current = useSyncExternalStore(subscribe, getPreview);
      const marker = useRef<View>(null);
      const [focused] = useComposers({ focused: true });
      const [owner] = useComposers({ agentId });
      const focusedHere = focused && focused === owner;
      useEffect(() => {
        if (current?.active.agentId === agentId && !focusedHere) retire(current);
      }, [current, focusedHere]);
      const active = current?.active;
      const canAct = () => preview === current && !current?.closing;
      return <>
        <View ref={marker} collapsable={false}>
          <Icon name={reviewIcon} size={props.size} color={props.color} />
        </View>
        {current && active?.agentId === agentId && focusedHere && <QueryClientProvider client={cache}><Overlay {...{ client, marker, active, botId, props, canAct }}
          closing={current.closing ? current : null} onMount={mountOverlay} onExited={retire} reopen={openLatest}
          onClose={() => { if (canAct()) select(null); }}
          onConfirming={(pending) => {
            if (pending) confirming = active;
            else if (confirming === active) confirming = null;
          }}
          onResolved={(replacementId, drafts) => {
            if (preview?.active !== active || preview.closing) return;
            const ids = scopes?.get(agentId)?.draftIds;
            const nextId = replacementId ?? (drafts && (ids?.includes(active.id) ? drafts[0]?.id : ids?.[0]));
            select(nextId ? {
              agentId, id: nextId, changed: Boolean(replacementId), draft: drafts?.find(({ id }) => id === nextId),
            } : null);
          }} /></QueryClientProvider>}
      </>;
    }
    const registration = client.addComposerPill({
      id: "review-draft", agentId, workspaceId,
      button: { title: messages.message("reviewOpen"), icon: ReviewIcon, behavior: { kind: "action", onPress: openLatest } },
    });
    pills.set(agentId, { workspaceId, remove: registration.remove });
  }

  function syncPills() {
    for (const [agentId, pill] of pills) {
      const scope = scopes?.get(agentId);
      // Keep the composer anchor mounted until the last draft has left the screen.
      if (scope?.workspaceId === pill.workspaceId || (!scope && preview?.active.agentId === agentId)) continue;
      if (preview?.active.agentId === agentId) preview = null;
      pill.remove();
      pills.delete(agentId);
    }
    for (const scope of scopes?.values() ?? []) if (!pills.has(scope.agentId)) addPill(scope);
  }

  const stop = client.subscribe(reviewChanges, {}, ({ scopes: next, proposed }) => {
    scopes = new Map(next.map((scope) => [scope.agentId, scope]));
    const selection = preview?.closing ? null : preview?.active;
    if (proposed && selection?.agentId === proposed.agentId && proposed.replace === selection.id) {
      updatePreview({ agentId: proposed.agentId, id: proposed.id, changed: proposed.conflict });
    } else {
      const ids = selection && scopes.get(selection.agentId)?.draftIds;
      // The subscription may remove the confirmed draft before the RPC returns the next one.
      if (selection && !ids?.includes(selection.id) && (selection !== confirming || !ids?.length)) updatePreview(null);
      if ((!preview || preview.closing) && proposed) {
        const [focused] = client.composers({ focused: true });
        if (focused && focused === client.composers({ agentId: proposed.agentId })[0]) {
          updatePreview({ agentId: proposed.agentId, id: proposed.id });
        }
      }
    }
    syncPills();
    emit();
  });
  void stop.ready.catch(() => undefined);

  function Timeline({ item: { data }, agentId, theme, layout }: PluginTimelineItemProps<ReviewRow>) {
    const { t } = useTranslation(messages);
    const drafts = useSyncExternalStore(subscribe, getScopes);
    const available = data.state === "pending" && drafts?.get(agentId)?.draftIds.includes(data.id);
    return <UiMetrics compact={layout.compact || layout.platform !== "web"}>
      <View style={{ ...row, gap: 12, flexWrap: "wrap", paddingVertical: 8 }}>
        <View style={{ flexShrink: 1, minWidth: 0, gap: 4 }}>
          <ModalText theme={theme} strong>{data.name}</ModalText>
          <ModalText theme={theme} muted size="caption">{t(data.state === "pending" && drafts && !available ? "reviewExpired" : rowLabels[data.state])}</ModalText>
        </View>
        {available && <Button theme={theme} quiet icon={reviewIcon} label={t("reviewOpen")} onPress={() => open(agentId, data.id)} />}
      </View>
    </UiMetrics>;
  }

  return { Timeline, useScopes: () => useSyncExternalStore(subscribe, getScopes, getScopes), dispose() {
    preview = null;
    scopes = null;
    confirming = null;
    mountedOverlay = null;
    stop();
    for (const pill of pills.values()) pill.remove();
    pills.clear();
    listeners.clear();
  } };
}

type ReviewContentProps = {
  client: PluginClientContext; active: Selection; botId: string;
  canAct(): boolean; onClose(): void; onConfirming(pending: boolean): void;
  onResolved(replacementId?: string, drafts?: ReviewDraft[]): void;
};

const reviewOffset = 20;
const enterDuration = 260;
const peakTime = Math.round(enterDuration * 0.64);

function useReduceMotion() {
  const [preference] = useState(webMotionPreference);
  const [reduced, setReduced] = useState(() => preference?.matches ?? (Platform.OS === "web" ? false : null));
  useEffect(() => {
    if (preference) {
      const update = () => setReduced(preference.matches);
      preference.addEventListener("change", update);
      update();
      return () => preference.removeEventListener("change", update);
    }
    if (Platform.OS === "web") return;
    let current = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      current = false;
      setReduced(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (enabled) => { if (current) setReduced(enabled); },
      () => { if (current) setReduced(false); },
    );
    return () => { current = false; subscription?.remove(); };
  }, [preference]);
  return reduced;
}

function Overlay({ marker, props, closing, onMount, onExited, reopen, ...content }: ReviewContentProps & {
  marker: React.RefObject<View | null>; props: PluginButtonIconProps; closing: Preview | null;
  onMount(): () => void; onExited(preview: Preview): void; reopen(): void;
}) {
  const { theme, layout } = props;
  const { width, height } = useWindowDimensions();
  const [frame, setFrame] = useState<ReturnType<typeof reviewPosition> | null>(null);
  const busy = useRef(false);
  const firstDraft = useRef(content.active.id);
  const reduced = useReduceMotion();
  const [translateY] = useState(() => new Animated.Value(reviewOffset));
  const [opacity] = useState(() => new Animated.Value(0));
  const settled = useRef(false);
  const panel = useRef<View | null>(null);
  const showPanel = useCallback((node: View | null) => {
    if (!node || panel.current === node) return;
    panel.current = node;
    showReviewAboveChat(node);
  }, []);
  const ready = frame !== null && reduced !== null;

  useLayoutEffect(() => {
    const unmount = onMount();
    showReviewAboveChat(panel.current);
    return () => {
      hideReviewAboveChat(panel.current);
      unmount();
    };
  }, [onMount]);
  useLayoutEffect(() => {
    setReviewModalInert(panel.current, Boolean(closing));
    if (closing && (!ready || reduced)) {
      onExited(closing);
      return;
    }
    if (!ready) return;
    if (reduced) {
      translateY.setValue(0);
      opacity.setValue(1);
      settled.current = true;
      return;
    }
    if (!closing && settled.current) return;
    settled.current = false;
    const removeReopenListener = closing ? allowReviewReopen(marker.current, reopen) : undefined;
    const timing = (value: Animated.Value, toValue: number, duration: number, easing: (value: number) => number) =>
      Animated.timing(value, { toValue, duration, easing, useNativeDriver: Platform.OS !== "web", isInteraction: false });
    const enterEasing = Easing.bezier(0.17, 0.72, 0.25, 1);
    const exitEasing = Easing.bezier(0.42, 0, 0.82, 0.55);
    const animation = closing ? Animated.parallel([
      timing(translateY, reviewOffset, 135, exitEasing),
      timing(opacity, 0, 135, exitEasing),
    ]) : Animated.parallel([
      Animated.sequence([
        timing(translateY, -3, peakTime, enterEasing),
        timing(translateY, 0, enterDuration - peakTime, Easing.bezier(0.24, 0.58, 0.44, 1)),
      ]),
      timing(opacity, 1, enterDuration, enterEasing),
    ]);
    animation.start(({ finished }) => {
      if (!finished) return;
      if (closing) onExited(closing);
      else settled.current = true;
    });
    return () => {
      animation.stop();
      removeReopenListener?.();
    };
  }, [closing, marker, onExited, opacity, ready, reduced, reopen, translateY]);

  useEffect(() => {
    let mounted = true;
    function update(anchor: ReviewAnchor | null) {
      if (!mounted || !anchor) return;
      const next = reviewPosition(anchor, height);
      setFrame((previous) => previous && next.left === previous.left && next.bottom === previous.bottom &&
        next.width === previous.width && next.maxHeight === previous.maxHeight ? previous : next);
    }
    function measure() {
      if (Platform.OS === "web") {
        update(readComposerAnchor(marker.current));
      } else {
        marker.current?.measureInWindow((_, y, __, h) => {
          // The icon sits at the center of the host's 32-point composer pill.
          if (h > 0) update({ left: 16, width: width - 32, bottom: y + h / 2 + 16, boundaryTop: 32 });
        });
      }
    }
    measure();
    const timer = setInterval(measure, 100);
    return () => { mounted = false; clearInterval(timer); };
  }, [height, marker, width]);

  if (!frame || !ready) return null;
  return <Modal visible transparent animationType="none" onRequestClose={() => { if (!closing && !busy.current) content.onClose(); }}>
    <View style={{ flex: 1 }} pointerEvents="box-none">
      <Animated.View ref={showPanel} collapsable={false} testID="paseo-bots-review-preview"
        pointerEvents={closing ? "none" : "auto"} accessibilityElementsHidden={Boolean(closing)}
        importantForAccessibility={closing ? "no-hide-descendants" : "auto"} style={{
        ...frame, position: "absolute", opacity, transform: [{ translateY }], backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border, borderWidth: 1, borderRadius: 12,
        ...Platform.select({
          web: { boxShadow: "0 8px 28px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.18)" },
          default: { shadowColor: "#000", shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.32, shadowRadius: 16, elevation: 12 },
        }),
      }}>
        <UiMetrics compact={layout.compact || layout.platform !== "web" || frame.width < 440}>
          <ReviewContent key={content.active.id} {...content} {...{ theme, busy }}
            host={props.host} fade={firstDraft.current !== content.active.id} />
        </UiMetrics>
      </Animated.View>
    </View>
  </Modal>;
}

function ReviewContent({ client, active, botId, theme, busy, host, fade, canAct, onClose, onConfirming, onResolved }:
  ReviewContentProps & { theme: Theme; busy: React.RefObject<boolean>; host: PluginButtonIconProps["host"]; fade: boolean }) {
  const { id, agentId } = active;
  const data = useAssistantData();
  const { t } = data;
  const scope = { botId, agentId };
  const [draft, setDraft] = useState(active.draft);
  const [edited, setEdited] = useState<Profile>();
  const profile = draft?.kind === "bot.create" && !draft.created ? edited ?? draft.after : undefined;
  const [loading, setLoading] = useState(!active.draft);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<"" | "incomplete" | "reviewExpired" | ReturnType<typeof assistantErrorKey>>("");
  const [pending, setPending] = useState<Resolve | null>(null);
  const [selectedTasks, setSelectedTasks] = useState<number[]>([]);
  const [retryingTask, setRetryingTask] = useState<number>();
  const [opacity] = useState(() => new Animated.Value(fade ? 0.4 : 1));

  useEffect(() => {
    if (!fade) return;
    let mounted = true;
    let animation: Animated.CompositeAnimation | undefined;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!mounted) return;
      if (reduceMotion) {
        opacity.setValue(1);
      } else {
        animation = Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: Platform.OS !== "web" });
        animation.start();
      }
    }).catch(() => { if (mounted) opacity.setValue(1); });
    return () => { mounted = false; animation?.stop(); };
  }, [fade, opacity]);

  useEffect(() => {
    if (active.draft) return;
    let mounted = true;
    setLoading(true);
    setError("");
    void client.rpc(reviewRpc, { ...scope, op: "list" }).then((result) => {
      if (!mounted) return;
      const draft = result.drafts.find((item) => item.id === id);
      if (!draft) setError(result.error === "AGENT_NOT_FOUND" || !result.error ? "reviewExpired" : "failed");
      setDraft(draft);
    }).catch(() => { if (mounted) setError("failed"); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [active.draft, agentId, botId, id, client, attempt]);

  async function resolve(op: Resolve, taskIndex?: number) {
    if (!canAct() || busy.current) return;
    if (op === "confirm" && profile && !profile.name.trim()) return setError("incomplete");
    busy.current = true;
    if (op !== "discard") onConfirming(true);
    setPending(op);
    setRetryingTask(taskIndex);
    setError("");
    try {
      const result = await client.rpc(reviewRpc, op === "retry" ? { ...scope, op, id, taskIndex: taskIndex! }
        : op === "confirm" ? { ...scope, op, id, selectedTasks, profile } : { ...scope, op, id });
      if (result.error) setError(result.error === "REVIEW_NOT_FOUND" ? "reviewExpired" : assistantErrorKey(result.error));
      else {
        const updated = result.drafts.find((item) => item.id === id);
        if (updated?.kind === "bot.create" && updated.created) setDraft(updated);
        else onResolved(result.replacementId, op !== "discard" ? result.drafts : undefined);
      }
    } catch {
      setError("failed");
      if (op !== "discard") {
        // A lost response may have left a partial result on the original card.
        const result = await client.rpc(reviewRpc, { ...scope, op: "list" }).catch(() => undefined);
        const updated = result?.drafts.find((item) => item.id === id);
        if (updated?.kind === "bot.create" && updated.created) setDraft(updated);
      }
    } finally {
      busy.current = false;
      if (op !== "discard") onConfirming(false);
      setPending(null);
      setRetryingTask(undefined);
    }
  }

  return <Animated.View style={{ opacity, flexShrink: 1 }}>
    <ReviewPanel {...{ draft, theme, t, loading, pending, onClose, selectedTasks, retryingTask }} changed={active.changed}
      profileFields={profile && <BotProfileFields {...{ theme, data, profile }} hostId={host.id}
        hostField={<ModalText theme={theme}>{host.label || host.id}</ModalText>}
        pending={pending !== null} onChange={(fields) => setEdited((current) => ({ ...(current ?? profile), ...fields }))} />}
      error={error ? t(error) : ""} onResolve={(op) => void resolve(op)}
      onTaskSelection={(index, selected) => setSelectedTasks((current) =>
        selected ? [...new Set([...current, index])] : current.filter((item) => item !== index))}
      onRetryTask={(index) => void resolve("retry", index)}
      onRetry={() => { if (canAct()) setAttempt((count) => count + 1); }} />
  </Animated.View>;
}
