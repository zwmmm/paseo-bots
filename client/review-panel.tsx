import type { McpEntry, McpReview } from "../shared/private-mcp";
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { AccessibilityInfo, Platform, Pressable, ScrollView, Switch, View, type ViewStyle } from "react-native";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Markdown, SettingsRow, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { HubBindingPreview, NewBotSkill, NewBotTaskReview, Profile, ReviewDraft, SkillManagementReview, TaskChangeReview } from "../shared/bots";
import { agentConfigSummary } from "./bot-agent-settings";
import { readableMuted } from "./colors";
import { EventFieldGroup, EventFieldRow, EventReadField, eventLabel, eventSourceLabel } from "./event-tasks";
import { isUnattendedMode } from "../shared/task-permissions";
import { assistantErrorKey } from "./data";
import { ReviewTextDiff } from "./review-text-diff";
import { messages } from "./strings";
import { ActionBar, Button, ErrorDescription, Message, ModalLoading, ModalText, Portrait, ReviewControlReveal, Status, row, wrapRow, useUiMetrics, type Theme } from "./ui";
import { describeInvalidControl, reviewFocus } from "./web";

type TextFor = ReturnType<typeof useTranslation<typeof messages.resources.en>>["t"];
const titles = {
  "bot.create": "reviewCreateBot", "bot.edit": "reviewEditBot",
  "skill.create": "reviewCreateSkill", "skill.edit": "reviewEditSkill",
} as const;

const skillTitles = {
  enable: "reviewEnableSkill", disable: "reviewDisableSkill", restore: "reviewRestoreSkill",
  delete: "reviewDeleteSkill", import: "reviewImportSkill",
} as const;
const taskTitles = {
  create: "reviewCreateTask", edit: "reviewEditTask", pause: "reviewPauseTask",
  resume: "reviewResumeTask", run: "reviewRunTask", delete: "reviewDeleteTask",
} as const;

export function reviewLabels(draft: ReviewDraft) {
  if (draft.kind === "mcp.change") return {
    title: ({ create: "mcpReviewAdd", edit: "mcpReviewEdit", delete: "mcpReviewDelete" } as const)[draft.action],
    confirm: ({ create: "mcpConfirmAdd", edit: "mcpConfirmEdit", delete: "mcpConfirmDelete" } as const)[draft.action],
  };
  if (draft.kind === "event-task.change") return {
    title: ({ create: "eventAdd", edit: "eventEdit", pause: "eventPause", resume: "eventResume", delete: "eventDelete" } as const)[draft.action],
    confirm: ({ create: "reviewConfirm", edit: "reviewConfirm", pause: "pause", resume: "resume", delete: "remove" } as const)[draft.action],
  };
  if (draft.kind === "hub.binding") return draft.action === "bind"
    ? { title: "hubReviewBind", confirm: "hubBind" } as const
    : { title: "hubReviewUnbind", confirm: "hubUnbind" } as const;
  if (draft.kind === "skill.manage") return {
    title: skillTitles[draft.action], confirm: draft.action === "delete" ? "remove" : "reviewConfirm",
  } as const;
  if (draft.kind === "task.change") return {
    title: taskTitles[draft.action],
    confirm: ({ create: "reviewConfirmCreate", edit: "reviewConfirmEdit", pause: "pause", resume: "resume", run: "run", delete: "remove" } as const)[draft.action],
  } as const;
  return { title: titles[draft.kind], confirm: draft.kind === "bot.create" || draft.kind === "skill.create" ?
    "reviewConfirmCreate" : "reviewConfirmEdit" } as const;
}

export function reviewObjectName(draft: ReviewDraft) {
  if (draft.kind === "mcp.change") return (draft.after ?? draft.before)?.name;
  if (draft.kind === "event-task.change") return "";
  if ("skill" in draft) return draft.skill;
  if (draft.kind === "skill.manage") return draft.skills.map(({ id }) => id).join(", ");
  if (draft.kind === "task.change") {
    const task = draft.after ?? draft.before;
    return task?.name ?? task?.cron ?? draft.targetId;
  }
  return draft.kind === "hub.binding" ? draft.trigger.name : draft.after.name;
}

function EventTaskReviewContent({ draft, theme, t }: {
  draft: Extract<ReviewDraft, { kind: "event-task.change" }>; theme: Theme; t: TextFor;
}) {
  const [width, setWidth] = useState(0);
  const narrow = width > 0 && width < 396;
  const config = draft.after ?? draft.before;
  if (!config) return null;
  const { trigger, agent, prompt } = config;
  const model = [agent.provider, agent.model, agent.thinkingOptionId].filter(Boolean).join(" · ");
  return <View style={{ gap: 16 }} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
    <EventFieldGroup {...{ theme, narrow }} testID="bot-event-review-trigger" title={t("eventTriggerGroup")}>
      <EventFieldRow narrow={narrow}>
        <EventReadField theme={theme} label={t("eventSource")} column={!narrow}>
          <ModalText theme={theme}>{t(eventSourceLabel[trigger.source])}</ModalText>
        </EventReadField>
        <EventReadField theme={theme} label={t("eventType")} column={!narrow}>
          <ModalText theme={theme}>{t(eventLabel[trigger.event])}</ModalText>
        </EventReadField>
      </EventFieldRow>
      {trigger.source === "github" && <EventReadField theme={theme} label={t("eventRepository")}>
        <ModalText theme={theme}>{trigger.repository}</ModalText>
      </EventReadField>}
    </EventFieldGroup>
    <EventFieldGroup {...{ theme, narrow }} testID="bot-event-review-execution" title={t("eventExecutionGroup")}>
      <EventFieldRow narrow={narrow}>
        <EventReadField theme={theme} label={t("scheduleModel")} column={!narrow}>
          <ModalText theme={theme}>{model}</ModalText>
        </EventReadField>
        <EventReadField theme={theme} label={t("reviewPermissionMode")} column={!narrow}>
          <ModalText theme={theme}>{agent.modeId}</ModalText>
        </EventReadField>
      </EventFieldRow>
      <EventReadField theme={theme} label={t("eventPrompt")}><Markdown>{prompt}</Markdown></EventReadField>
    </EventFieldGroup>
    <ModalText theme={theme} muted size="caption">{t(draft.action === "delete" || draft.action === "pause" ? "eventRemoveHint" : "eventAutoRunHint")}</ModalText>
  </View>;
}

function Field({ theme, label, children, style }: { theme: Theme; label: string; children: ReactNode; style?: ViewStyle }) {
  return <View style={[{ gap: 8 }, style]}>
    <ModalText theme={theme} muted strong size="caption">{label}</ModalText>
    {children}
  </View>;
}

export function HubReviewDetails({ draft, theme, t, showPrompt }: {
  draft: HubBindingPreview; theme: Theme; t: TextFor; showPrompt: boolean;
}) {
  const { trigger } = draft;
  return <View style={{ gap: 12 }}>
    <ModalText theme={theme}>{t(draft.action === "bind" ? "hubNextEvent" : "hubUnbindEffect")}</ModalText>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      <Field theme={theme} label={t("hubOrganization")}><ModalText theme={theme}>{trigger.organizationSlug ?? trigger.organizationId}</ModalText></Field>
      <Field theme={theme} label={t("eventTasks")}><ModalText theme={theme}>{trigger.event}</ModalText></Field>
      <Field theme={theme} label={t("scheduleAgent")}><ModalText theme={theme}>
        {[trigger.provider, trigger.model ?? t("agentDefault")].filter(Boolean).join(" / ")}
      </ModalText></Field>
      <Field theme={theme} label={t("reviewPermissionMode")}><ModalText theme={theme}>{trigger.mode}</ModalText></Field>
      <Field theme={theme} label={t("hubReturnChat")}><ModalText theme={theme}>{draft.botName}</ModalText></Field>
    </View>
    {showPrompt && trigger.prompt && <Field theme={theme} label={t("taskPrompt")}><Markdown>{trigger.prompt}</Markdown></Field>}
  </View>;
}

function ProfileIdentity({ theme, profile, showColor }: { theme: Theme; profile: Profile; showColor?: boolean }) {
  return <View style={{ ...row, gap: 12 }}>
    <Portrait bot={profile} size={40} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <ModalText theme={theme} strong>{profile.name}</ModalText>
      {showColor && <ModalText theme={theme} muted size="caption">{profile.color.toUpperCase()}</ModalText>}
    </View>
  </View>;
}

function Comparison({ theme, t, before, after }: { theme: Theme; t: TextFor; before: ReactNode; after: ReactNode }) {
  const column = { flexBasis: 200, flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 4 };
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, padding: 12,
    borderWidth: 1, borderRadius: 8, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 }}>
    <View style={column}><ModalText theme={theme} muted size="caption">{t("reviewBefore")}</ModalText>{before}</View>
    <View style={column}><ModalText theme={theme} muted size="caption">{t("reviewAfter")}</ModalText>{after}</View>
  </View>;
}

export function McpReviewContent({ draft, theme, t }: { draft: McpReview; theme: Theme; t: TextFor }) {
  const { before, after, action } = draft;
  const server = (after ?? before)!;
  const connectionKey = server.connection.type === "http" ? "mcpUrl" : "mcpCommand";
  const { foregroundMuted, foreground, surface2 } = theme.colors;
  const transport = (entry: McpEntry) => t(entry.connection.type === "http" ? "mcpHttp" : "mcpStdio");
  const value = (entry: McpEntry | undefined, key: "name" | "mcpTransport" | "mcpEnabled" | "mcpUrl" | "mcpCommand" | "mcpArgs") => {
    if (!entry) return;
    switch (key) {
      case "name": return entry.name;
      case "mcpTransport": return transport(entry);
      case "mcpEnabled": return t(entry.enabled ? "mcpEnabled" : "mcpDisabled");
      case "mcpUrl": return entry.connection.type === "http" ? entry.connection.url : undefined;
      case "mcpCommand": return entry.connection.type === "stdio" ? entry.connection.command : undefined;
      case "mcpArgs": return entry.connection.type === "stdio" ? JSON.stringify(entry.connection.args) : undefined;
    }
  };
  return <View style={{ gap: 12, borderRadius: 8, backgroundColor: surface2, padding: 16 }}>
    <View style={row}>
      <View style={{ flexShrink: 1, minWidth: 0 }}><ModalText theme={theme} strong>{server.name}</ModalText></View>
      <ModalText theme={theme} color={readableMuted(foregroundMuted, foreground, surface2)} size="caption">{transport(server)}</ModalText>
    </View>
    {(action === "delete" ? [connectionKey] as const : ["name", "mcpTransport", "mcpUrl", "mcpCommand", "mcpArgs", "mcpEnabled"] as const)
      .map((key) => {
        const old = value(before, key);
        const next = value(after, key);
        if (action === "edit") return old === next ? null : <ReviewTextDiff key={key} theme={theme}
          title={t(key)} before={old ?? ""} after={next ?? ""} lineNumbers={false} />;
        if (action === "create" && (key === "name" || key === "mcpTransport" || next === undefined)) return null;
        return <EventReadField key={key} theme={theme} label={t(key)}>
          <ModalText theme={theme}>{next ?? old}</ModalText>
        </EventReadField>;
      })}
  </View>;
}

function ProfileAgentConfig({ theme, t, config }: { theme: Theme; t: TextFor; config: Profile["agentConfig"] }) {
  return <>
    <ModalText theme={theme}>{agentConfigSummary(config, t("hostDefault"))}</ModalText>
    {Object.entries(config?.options ?? {}).map(([key, value]) => <ModalText key={key} theme={theme}>
      {key} · {typeof value === "boolean" ? t(value ? "enabled" : "disabled") : value}
    </ModalText>)}
  </>;
}

function BotChanges({ draft, theme, t }: { draft: Extract<ReviewDraft, { kind: "bot.edit" }>; theme: Theme; t: TextFor }) {
  const { before, after } = draft;
  const portraitChanged = before.portrait !== after.portrait || before.color !== after.color;
  return <>
    <ProfileIdentity theme={theme} profile={before} />
    {before.name !== after.name && <Field theme={theme} label={t("name")}><Comparison {...{ theme, t }}
      before={<ModalText theme={theme}>{before.name}</ModalText>} after={<ModalText theme={theme}>{after.name}</ModalText>} /></Field>}
    {portraitChanged && <Field theme={theme} label={t("avatar")}><Comparison {...{ theme, t }}
      before={<View style={row}><Portrait bot={before} size={30} /><ModalText theme={theme}>{before.color.toUpperCase()}</ModalText></View>}
      after={<View style={row}><Portrait bot={after} size={30} /><ModalText theme={theme}>{after.color.toUpperCase()}</ModalText></View>} /></Field>}
    {before.role !== after.role && <Field theme={theme} label={t("instructions")}><Comparison {...{ theme, t }}
      before={<Markdown>{before.role || "—"}</Markdown>} after={<Markdown>{after.role || "—"}</Markdown>} /></Field>}
    {(before.delegationNote ?? "") !== (after.delegationNote ?? "") && <Field theme={theme} label={t("delegationNote")}>
      <Comparison {...{ theme, t }} before={<ModalText theme={theme}>{before.delegationNote || "—"}</ModalText>}
        after={<ModalText theme={theme}>{after.delegationNote || "—"}</ModalText>} />
    </Field>}
    {JSON.stringify(before.agentConfig ?? null) !== JSON.stringify(after.agentConfig ?? null) && <Field theme={theme} label={t("botAdvanced")}>
      <Comparison {...{ theme, t }} before={<ProfileAgentConfig {...{ theme, t }} config={before.agentConfig} />}
        after={<ProfileAgentConfig {...{ theme, t }} config={after.agentConfig} />} />
    </Field>}
  </>;
}

function SkillContent({ draft, theme, t }: {
  draft: Extract<ReviewDraft, { kind: "skill.create" | "skill.edit" }>; theme: Theme; t: TextFor;
}) {
  const [preview, setPreview] = useState(false);
  return <>
    <View style={{ gap: 4 }}>
      <ModalText theme={theme} strong>{draft.skill}</ModalText>
      <ModalText theme={theme} muted size="caption">{t("reviewOwner", { name: draft.owner })}</ModalText>
    </View>
    {draft.kind === "skill.edit" && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} outline label={t(preview ? "reviewViewChanges" : "reviewMarkdownPreview")}
        onPress={() => setPreview(!preview)} />
    </View>}
    <ReviewTextDiff theme={theme} title="SKILL.md" testID="paseo-bots-skill-diff"
      before={draft.kind === "skill.edit" && !preview ? draft.before : undefined} after={draft.after} />
  </>;
}

function SkillManagement({ draft, theme, t }: { draft: SkillManagementReview; theme: Theme; t: TextFor }) {
  return <>
    <ModalText theme={theme} muted size="caption">{t("reviewOwner", { name: draft.owner })}</ModalText>
    {draft.skills.map((skill) => <View key={skill.id} style={{ gap: 8 }}>
      <ModalText theme={theme} strong>{skill.id}</ModalText>
      {!!skill.description && <ModalText theme={theme}>{skill.description}</ModalText>}
      {draft.action === "import" ? <>
        {skill.url && <ModalText theme={theme} muted>{skill.url}</ModalText>}
        {skill.revision && <ModalText theme={theme} muted size="caption">{skill.revision}</ModalText>}
        <Markdown>{skill.body}</Markdown>
      </> : <ModalText theme={theme} muted>{t(skill.enabled ? "enabled" : "disabled")}</ModalText>}
      {draft.restoredContent && <Comparison {...{ theme, t }}
        before={<Markdown>{skill.body}</Markdown>}
        after={<Markdown>{draft.restoredContent}</Markdown>} />}
    </View>)}
  </>;
}

function TaskChangeContent({ draft, theme, t }: { draft: TaskChangeReview; theme: Theme; t: TextFor }) {
  const { before, after } = draft;
  const task = after ?? before;
  if (!task) return null;
  const status = { active: t("active"), paused: t("paused"), completed: t("finished") } as Record<string, string>;
  const settings = [
    { label: "reviewCadence", value: task.everyMs === undefined ? task.cron || "—" :
      t("reviewInterval", { seconds: task.everyMs / 1000 }) },
    { label: "reviewTimezone", value: task.timezone },
    { label: "scheduleAgent", value: task.agent ? [task.agent.provider, task.agent.model ?? t("agentDefault"),
      task.agent.thinkingOptionId].filter(Boolean).join(" / ") : t("reviewCurrentAgent") },
    { label: "reviewScheduleStatus", value: status[task.status] ?? task.status },
  ] as const;
  return <>
    <Field theme={theme} label={t("taskPrompt")}>
      <Markdown>{task.prompt}</Markdown>
    </Field>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, paddingTop: 16,
      borderTopWidth: 1, borderColor: theme.colors.border }}>
      {settings.map(({ label, value }) => <Field key={label} theme={theme} label={t(label)}
        style={{ flexBasis: "44%", flexGrow: 1, minWidth: 0 }}>
        <ModalText theme={theme}>{value}</ModalText>
      </Field>)}
    </View>
  </>;
}

function CreationSkill({ skill, theme, t }: { skill: NewBotSkill; theme: Theme; t: TextFor }) {
  const [expanded, setExpanded] = useState(false);
  return <Field theme={theme} label={skill.id}>
    {!!skill.description && <ModalText theme={theme}>{skill.description}</ModalText>}
    <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} quiet label={t(expanded ? "reviewHideSkill" : "reviewShowSkill")} onPress={() => setExpanded(!expanded)} />
    </View>
    {expanded && <ModalText theme={theme}>{skill.body}</ModalText>}
  </Field>;
}

function CreationGroup({ theme, label, summary, expanded, onToggle, children, buttonRef }: {
  theme: Theme; label: string; summary: string; expanded: boolean; onToggle(): void; children: ReactNode;
  buttonRef?: Ref<View>;
}) {
  const bodyId = useId();
  const { target } = useUiMetrics();
  return <View style={{ paddingHorizontal: 12, borderRadius: 8, backgroundColor: theme.colors.surface2 }}>
    <Pressable ref={buttonRef} accessibilityRole="button" accessibilityLabel={`${label} · ${summary}`}
      accessibilityState={{ expanded }} aria-expanded={expanded} aria-controls={bodyId} onPress={onToggle}
      style={{ ...row, minHeight: Math.max(44, target), paddingVertical: 4 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <ModalText theme={theme} strong>{label}</ModalText>
      </View>
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <ModalText theme={theme} muted size="caption">{summary}</ModalText>
      </View>
      <View aria-hidden>
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={15} color={theme.colors.foregroundMuted} />
      </View>
    </Pressable>
    <View nativeID={bodyId} style={{ display: expanded ? "flex" : "none", paddingBottom: 12, gap: 12 }}>
      {children}
    </View>
  </View>;
}

function CreationTask({ task, theme, t, created, selected, busy, onSelect, onRetry, retrying, issue, issueTarget, issueSwitch }: {
  task: NewBotTaskReview; theme: Theme; t: TextFor; created: boolean; selected: boolean; busy: boolean;
  onSelect(value: boolean): void; onRetry?(): void; retrying?: boolean;
  issue?: string; issueTarget?: Ref<View>; issueSwitch?: (control: Switch | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const errorId = useId();
  const name = task.name ?? t("reviewUnnamedSchedule");
  const enableLabel = t("reviewEnableNewTask", { name });
  const settings = [
    [t("reviewCadence"), task.cron ?? task.sourceSchedule],
    [t("reviewTimezone"), task.timezone],
    [t("scheduleAgent"), task.agent && [task.agent.provider, task.agent.model, task.agent.thinkingOptionId].filter(Boolean).join(" / ")],
  ] as const;
  return <View style={{ gap: 6, paddingVertical: 8 }}>
    <View ref={issueTarget} collapsable={false} style={{ gap: 6 }}>
      <ModalText theme={theme} strong>{name}</ModalText>
      {task.sourceActive !== undefined && <ModalText theme={theme} muted size="caption">
        {t(task.sourceActive ? "reviewSourceTaskEnabled" : "reviewSourceTaskPaused")}
      </ModalText>}
      {!created && <SettingsRow label={enableLabel}>
        <View style={{ borderWidth: 1, borderRadius: 16, padding: 2,
          borderColor: issue ? theme.colors.statusDanger : "transparent" }}>
          <Switch ref={(control) => {
            issueSwitch?.(control);
            describeInvalidControl(control, issue ? errorId : undefined);
          }} accessibilityLabel={enableLabel} value={selected}
            accessibilityHint={Platform.OS !== "web" ? issue : undefined}
            trackColor={{ false: theme.colors.surface1, true: theme.colors.accent }}
            thumbColor={selected ? theme.colors.accentForeground : theme.colors.foregroundMuted}
            disabled={busy || (!!task.error && !selected)} onValueChange={onSelect} />
        </View>
      </SettingsRow>}
      {issue && <ErrorDescription id={errorId} text={issue} />}
    </View>
    {created && <ModalText theme={theme} muted>
      {t(task.state === "created" ? "reviewTaskCreated" : task.state === "failed" ? "reviewTaskFailed" : "reviewTaskSkipped")}
    </ModalText>}
    {task.error && !issue && <Message theme={theme} text={t(assistantErrorKey(task.error))} />}
    {onRetry && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} outline label={t("reviewRetryThisTask")} accessibleLabel={t("reviewRetryTask", { name })}
        disabled={busy} busy={retrying} onPress={onRetry} />
    </View>}
    <ModalText theme={theme} muted size="caption">{t("reviewPermissionMode")} · {task.agent?.modeId ??
      t(task.agent && !task.error ? "agentDefault" : "reviewTaskMissing")}</ModalText>
    <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} quiet icon={expanded ? "ChevronUp" : "ChevronDown"}
        label={t(expanded ? "reviewHideTaskDetails" : "reviewShowTaskDetails")} onPress={() => setExpanded(!expanded)} />
    </View>
    {expanded && <>
      <Field theme={theme} label={t("taskPrompt")}>
        <ModalText theme={theme}>{task.prompt ?? t("reviewTaskMissing")}</ModalText>
      </Field>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {settings.map(([label, value]) => <Field key={label} theme={theme} label={label}>
          <ModalText theme={theme}>{value ?? t("reviewTaskMissing")}</ModalText>
        </Field>)}
      </View>
    </>}
  </View>;
}

export function ReviewPanel({ draft, theme, t, error, changed, loading, disabled, pending, onResolve, onRetry,
  selectedTasks, retryingTask, onTaskSelection, onRetryTask, profileFields, compact, onExpand,
  profileExpanded, onProfileToggle, taskIssue, memoryEnabled, onMemoryEnabledChange }: {
  draft?: ReviewDraft; theme: Theme; t: TextFor; error: string; changed?: boolean; loading: boolean; disabled: boolean;
  pending: "confirm" | "discard" | "retry" | null;
  selectedTasks: number[]; retryingTask?: number; profileFields?: ReactNode; compact: boolean;
  onExpand(): void;
  profileExpanded: boolean; onProfileToggle(): void;
  taskIssue?: { index?: number; reason: ReturnType<typeof assistantErrorKey> };
  onTaskSelection(index: number, selected: boolean): void; onRetryTask(index: number): void;
  onResolve(op: "confirm" | "discard"): void; onRetry?(): void;
  memoryEnabled: boolean; onMemoryEnabledChange(value: boolean): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [skillsExpanded, setSkillsExpanded] = useState(false);
  const [tasksExpanded, setTasksExpanded] = useState(false);
  const body = useRef<ScrollView>(null);
  const creationContent = useRef<View>(null);
  const taskButton = useRef<View>(null);
  const issueTarget = useRef<View>(null);
  const issueSwitch = useRef<Switch>(null);
  const openedTasks = useRef(false);
  const revealControl = useCallback((control: View, focus: boolean) => {
    if (Platform.OS === "web") {
      reviewFocus(control)?.reveal(focus);
    } else if (creationContent.current) {
      control.measureLayout(creationContent.current, (_x, y) => {
        body.current?.scrollTo({ y, animated: false });
        if (focus) AccessibilityInfo.sendAccessibilityEvent(control, "focus");
      });
    }
  }, []);
  const labels = draft && reviewLabels(draft);
  const creation = draft?.kind === "bot.create" ? draft : undefined;
  const created = creation?.created === true;
  const skills = creation?.skills;
  const tasks = creation?.tasks;
  useLayoutEffect(() => {
    if (created) body.current?.scrollTo({ y: 0, animated: false });
  }, [created]);
  useLayoutEffect(() => {
    if (taskIssue) setTasksExpanded(true);
  }, [taskIssue]);
  useLayoutEffect(() => {
    const opening = tasksExpanded && !openedTasks.current;
    openedTasks.current = tasksExpanded;
    if (!tasksExpanded || created || !creationContent.current || !(opening || (taskIssue && !disabled))) return;
    const indexed = taskIssue?.index !== undefined;
    const target = indexed ? issueTarget.current : taskButton.current;
    let current = true;
    target?.measureLayout(creationContent.current, (_x, y) => {
      if (!current) return;
      body.current?.scrollTo({ y, animated: false });
      if (!taskIssue || disabled) return;
      if (Platform.OS === "web") {
        reviewFocus(indexed ? issueSwitch.current : target)?.reveal(true);
      } else {
        const control = indexed ? issueSwitch.current : target;
        if (control) AccessibilityInfo.sendAccessibilityEvent(control, "focus");
      }
    });
    return () => { current = false; };
  }, [tasksExpanded, taskIssue, created, disabled]);
  const failures = tasks?.flatMap(({ state }, index) => state === "failed" ? [index] : []) ?? [];
  const retryIndex = failures.length === 1 ? failures[0] : undefined;
  const retryTask = retryIndex === undefined ? undefined : tasks?.[retryIndex];
  const showBody = expanded || !!creation || draft?.kind === "task.change" || draft?.kind === "hub.binding" || draft?.kind === "event-task.change";
  const task = draft?.kind === "task.change" ? draft.after ?? draft.before : undefined;
  const timing = task && [task.everyMs === undefined ? task.cron :
    t("reviewInterval", { seconds: task.everyMs / 1000 }), task.timezone].filter(Boolean).join(" · ");
  const permission = task && (task.agent?.modeId ?? t(task.agent ? "agentDefault" : "reviewCurrentAgent"));
  const taskAction = draft?.kind === "task.change" ? draft.action : undefined;
  const runsWithPermissions = taskAction && !["delete", "pause"].includes(taskAction);
  const unattended = (runsWithPermissions && isUnattendedMode(task?.agent?.modeId)) ||
    (!created && tasks?.some((candidate, index) => selectedTasks.includes(index) && isUnattendedMode(candidate.agent?.modeId)));
  const permissionHint = unattended ? "scheduleUnattended" : runsWithPermissions
    ? task?.agent ? "schedulePermissionHint" : "reviewChatPermissions"
    : creation && !created && selectedTasks.length > 0 ? "schedulePermissionHint" : undefined;
  const bodyStyle: ViewStyle & { overscrollBehaviorY?: "contain" } = {
    flexGrow: 0, flexShrink: 1, minHeight: 0,
    ...(Platform.OS === "web" && { overscrollBehaviorY: "contain" as const }),
  };
  const details = draft && !creation && draft.kind !== "event-task.change" && <Button theme={theme} quiet icon={expanded ? "ChevronUp" : "ChevronDown"}
    label={t(expanded ? "reviewHideDetails" : "reviewShowDetails")} onPress={() => {
      if (!expanded) onExpand();
      setExpanded(!expanded);
    }} />;
  const discard = draft && <Button theme={theme} label={t(created ? "reviewFinishTaskReview" : "reviewDiscard")} outline
    disabled={disabled} busy={pending === "discard"} onPress={() => onResolve("discard")} />;
  const confirm = labels && !created && <Button theme={theme} label={t(labels.confirm)} primary danger={labels.confirm === "remove"}
    disabled={disabled} busy={pending === "confirm"} onPress={() => onResolve("confirm")} />;
  const retry = retryTask && retryIndex !== undefined && <Button theme={theme} outline
    label={t("reviewRetryTask", { name: retryTask.name ?? t("reviewUnnamedSchedule") })}
    busy={retryingTask === retryIndex} disabled={disabled} onPress={() => onRetryTask(retryIndex)} />;
  const reload = onRetry && <Button theme={theme} label={t("retry")} primary onPress={onRetry} />;
  const fallbackTaskError = taskIssue && taskIssue.index === undefined
    ? `${t(taskIssue.reason)} ${t("reviewTaskConfigRecovery")}` : "";
  const taskDetails = tasks?.map((task, index) => <CreationTask key={index} {...{ task, theme, t, created }}
    selected={selectedTasks.includes(index)} busy={disabled} retrying={retryingTask === index}
    {...(taskIssue?.index === index && {
      issue: `${t(taskIssue.reason)} ${t("reviewTaskItemRecovery")}`, issueTarget,
      issueSwitch: (control: Switch | null) => { issueSwitch.current = control; },
    })}
    onSelect={(value) => onTaskSelection(index, value)}
    onRetry={failures.length > 1 && task.state === "failed" ? () => onRetryTask(index) : undefined} />);
  return <>
    {loading && <View style={{ paddingHorizontal: 12 }}><ModalLoading theme={theme} label={t("loading")} /></View>}
    {draft && showBody && <ScrollView ref={body} testID="paseo-bots-review-body" nestedScrollEnabled keyboardShouldPersistTaps="handled"
      style={bodyStyle}
      contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: creation ? 16 : 8, gap: creation ? 8 : 16 }}>
      {creation && <View ref={creationContent} collapsable={false} style={{ gap: 8 }}>
        {!created && <CreationGroup theme={theme} label={t("reviewBotSettings")}
          summary={t(memoryEnabled ? "reviewMemoryEnabled" : "reviewMemoryDisabled")}
          expanded={profileExpanded} onToggle={() => { if (!profileExpanded) onExpand(); onProfileToggle(); }}>
          <SettingsSwitch label={t("memoryEnabled")} value={memoryEnabled}
            disabled={disabled} onValueChange={onMemoryEnabledChange} />
          <ReviewControlReveal.Provider value={revealControl}>{profileFields}</ReviewControlReveal.Provider>
        </CreationGroup>}
        {!created && !!skills?.length && <CreationGroup theme={theme} label={t("reviewPrivateSkills")}
          summary={t("reviewSkillCount", { count: skills.length })} expanded={skillsExpanded}
          onToggle={() => { if (!skillsExpanded) onExpand(); setSkillsExpanded(!skillsExpanded); }}>
          {skills.map((skill) => <CreationSkill key={skill.id} {...{ skill, theme, t }} />)}
        </CreationGroup>}
        {!!tasks?.length && (created
          ? <Field theme={theme} label={t("scheduledTasks")}>{taskDetails}</Field>
          : <CreationGroup theme={theme} label={t("scheduledTasks")} expanded={tasksExpanded}
            buttonRef={taskButton}
            summary={t("reviewSelectedTaskCount", { selected: selectedTasks.length, total: tasks.length })}
            onToggle={() => setTasksExpanded(!tasksExpanded)}>
            {taskDetails}
          </CreationGroup>)}
      </View>}
      {draft.kind === "hub.binding" && <HubReviewDetails {...{ draft, theme, t }} showPrompt={expanded} />}
      {draft.kind === "bot.edit" && <BotChanges {...{ draft, theme, t }} />}
      {"skill" in draft && <SkillContent {...{ draft, theme, t }} />}
      {draft.kind === "skill.manage" && <SkillManagement {...{ draft, theme, t }} />}
      {draft.kind === "event-task.change" && <EventTaskReviewContent {...{ draft, theme, t }} />}
      {draft.kind === "task.change" && <>
        <View style={{ ...row, flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
          {!expanded && timing && <Field theme={theme} label={t("reviewCadence")}><ModalText theme={theme}>{timing}</ModalText></Field>}
          <Field theme={theme} label={t("reviewPermissionMode")}><ModalText theme={theme}>{permission}</ModalText></Field>
        </View>
        {expanded && <TaskChangeContent {...{ draft, theme, t }} />}
      </>}
    </ScrollView>}
    {(draft || error || changed || onRetry) && <View testID="paseo-bots-review-footer" style={{
      flexShrink: 0, paddingHorizontal: 12, paddingBottom: 10, borderTopWidth: showBody && !creation && draft?.kind !== "event-task.change" ? 1 : 0, borderColor: theme.colors.border,
    }}>
      {changed && <ModalText theme={theme} muted>{t("reviewRecheck")}</ModalText>}
      {creation && (error || fallbackTaskError)
        ? <Message theme={theme} text={error || fallbackTaskError} /> : <Status theme={theme} text={error} />}
      {failures.length > 0 && <ModalText theme={theme} muted size="caption">{t("reviewFailedTaskCount", { count: failures.length })}</ModalText>}
      {permissionHint && <ModalText theme={theme} muted size="caption">{t(permissionHint)}</ModalText>}
      {compact ? (
        // The host’s jump-to-bottom button floats in the center of the chat.
        <View style={{ flexDirection: "row", gap: 56, paddingTop: 8, alignItems: "flex-end" }}>
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start", gap: 6 }}>
            {details}
            {discard}
          </View>
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end", gap: 6 }}>
            {confirm}
            {retry}
            {reload}
          </View>
        </View>
      ) : <ActionBar leading={details}>{discard}{confirm}{retry}{reload}</ActionBar>}
    </View>}
  </>;
}
