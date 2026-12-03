import { useLayoutEffect, useState, type ReactNode } from "react";
import { Platform, ScrollView, View, type ViewStyle } from "react-native";
import { useTranslation } from "@getpaseo/plugin/client";
import { Markdown, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { HubBindingPreview, NewBotSkill, NewBotTaskReview, Profile, ReviewDraft, SkillManagementReview, TaskChangeReview } from "../shared/bots";
import { agentConfigSummary } from "./bot-agent-settings";
import { isUnattendedMode } from "../shared/task-permissions";
import { assistantErrorKey } from "./data";
import { ReviewTextDiff } from "./review-text-diff";
import { messages } from "./strings";
import { ActionBar, Button, ModalLoading, ModalText, Portrait, Status, row, type Theme } from "./ui";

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
  if ("skill" in draft) return draft.skill;
  if (draft.kind === "skill.manage") return draft.skills.map(({ id }) => id).join(", ");
  if (draft.kind === "task.change") {
    const task = draft.after ?? draft.before;
    return task?.name ?? task?.cron ?? draft.targetId;
  }
  return draft.kind === "hub.binding" ? draft.trigger.name : draft.after.name;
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

function CreationTask({ task, theme, t, created, selected, busy, onSelect, onRetry, retrying }: {
  task: NewBotTaskReview; theme: Theme; t: TextFor; created: boolean; selected: boolean; busy: boolean;
  onSelect(value: boolean): void; onRetry?(): void; retrying?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const name = task.name ?? t("reviewUnnamedSchedule");
  const settings = [
    [t("reviewCadence"), task.cron ?? task.sourceSchedule],
    [t("reviewTimezone"), task.timezone],
    [t("scheduleAgent"), task.agent && [task.agent.provider, task.agent.model, task.agent.thinkingOptionId].filter(Boolean).join(" / ")],
  ] as const;
  return <View style={{ gap: 6, borderTopWidth: 1, borderColor: theme.colors.border, paddingVertical: 8 }}>
    <ModalText theme={theme} strong>{name}</ModalText>
    {task.sourceActive !== undefined && <ModalText theme={theme} muted size="caption">
      {t("reviewSourceTaskStatus", { status: t(task.sourceActive ? "active" : "paused") })}
    </ModalText>}
    <ModalText theme={theme} muted size="caption">{t("reviewPermissionMode")} · {task.agent?.modeId ?? t("reviewTaskMissing")}</ModalText>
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
    {!created && <SettingsSwitch label={t("reviewEnableNewTask", { name })} value={selected}
      disabled={busy || !!task.error} onValueChange={onSelect} />}
    {created && <ModalText theme={theme} muted>
      {t(task.state === "created" ? "reviewTaskCreated" : task.state === "failed" ? "reviewTaskFailed" : "reviewTaskSkipped")}
    </ModalText>}
    {task.error && <Status theme={theme} text={t(assistantErrorKey(task.error))} />}
    {onRetry && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} outline label={t("reviewRetryThisTask")} accessibleLabel={t("reviewRetryTask", { name })}
        disabled={busy} busy={retrying} onPress={onRetry} />
    </View>}
  </View>;
}

export function ReviewPanel({ draft, theme, t, error, changed, loading, disabled, pending, onResolve, onRetry,
  selectedTasks, retryingTask, onTaskSelection, onRetryTask, profileFields, compact, nameFocusRequest, onExpand,
  memoryEnabled, onMemoryEnabledChange }: {
  draft?: ReviewDraft; theme: Theme; t: TextFor; error: string; changed?: boolean; loading: boolean; disabled: boolean;
  pending: "confirm" | "discard" | "retry" | null;
  selectedTasks: number[]; retryingTask?: number; profileFields?: ReactNode; compact: boolean; nameFocusRequest: number;
  onExpand(): void;
  onTaskSelection(index: number, selected: boolean): void; onRetryTask(index: number): void;
  onResolve(op: "confirm" | "discard"): void; onRetry?(): void;
  memoryEnabled: boolean; onMemoryEnabledChange(value: boolean): void;
}) {
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    if (nameFocusRequest) setExpanded(true);
  }, [nameFocusRequest]);
  const labels = draft && reviewLabels(draft);
  const created = draft?.kind === "bot.create" && draft.created === true;
  const tasks = draft?.kind === "bot.create" ? draft.tasks : undefined;
  const failures = tasks?.flatMap(({ state }, index) => state === "failed" ? [index] : []) ?? [];
  const retryIndex = failures.length === 1 ? failures[0] : undefined;
  const retryTask = retryIndex === undefined ? undefined : tasks?.[retryIndex];
  const showBody = expanded || draft?.kind === "bot.create" || draft?.kind === "task.change" || draft?.kind === "hub.binding";
  const task = draft?.kind === "task.change" ? draft.after ?? draft.before : undefined;
  const timing = task && [task.everyMs === undefined ? task.cron :
    t("reviewInterval", { seconds: task.everyMs / 1000 }), task.timezone].filter(Boolean).join(" · ");
  const permission = task && (task.agent?.modeId ?? t("reviewCurrentAgent"));
  const taskAction = draft?.kind === "task.change" ? draft.action : undefined;
  const runsWithPermissions = taskAction && !["delete", "pause"].includes(taskAction);
  const unattended = (runsWithPermissions && isUnattendedMode(task?.agent?.modeId)) ||
    (!created && tasks?.some((candidate, index) => selectedTasks.includes(index) && isUnattendedMode(candidate.agent?.modeId)));
  const permissionHint = unattended ? "scheduleUnattended" : runsWithPermissions
    ? task?.agent ? "schedulePermissionHint" : "reviewChatPermissions" : undefined;
  const bodyStyle: ViewStyle & { overscrollBehaviorY?: "contain" } = {
    flexGrow: 0, flexShrink: 1, minHeight: 0,
    ...(Platform.OS === "web" && { overscrollBehaviorY: "contain" as const }),
  };
  const details = draft && !created && <Button theme={theme} quiet icon={expanded ? "ChevronUp" : "ChevronDown"}
    label={t(draft.kind === "bot.create"
      ? expanded ? "reviewHideBotDetails" : "reviewShowBotDetails"
      : expanded ? "reviewHideDetails" : "reviewShowDetails")} onPress={() => {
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
  return <>
    {loading && <View style={{ paddingHorizontal: 12 }}><ModalLoading theme={theme} label={t("loading")} /></View>}
    {draft && showBody && <ScrollView testID="paseo-bots-review-body" nestedScrollEnabled keyboardShouldPersistTaps="handled"
      style={bodyStyle}
      contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8, gap: 16 }}>
      {draft.kind === "bot.create" && <>
        {!created && <SettingsSwitch label={t("memoryEnabled")} value={memoryEnabled}
          disabled={disabled} onValueChange={onMemoryEnabledChange} />}
        {!created && !expanded && !!draft.skills?.length && <Field theme={theme}
          label={t("reviewPrivateSkills", { count: draft.skills.length })}>
          {draft.skills.map(({ id }) => <ModalText key={id} theme={theme}>{id}</ModalText>)}
        </Field>}
        {expanded && !created && profileFields}
        {expanded && !created && !!draft.skills?.length && <Field theme={theme} label={t("skills")}>
          {draft.skills.map((skill) => <CreationSkill key={skill.id} {...{ skill, theme, t }} />)}
        </Field>}
        {!!draft.tasks?.length && <Field theme={theme} label={t("scheduledTasks")}>
          {draft.tasks.map((task, index) => <CreationTask key={index} {...{ task, theme, t, created }}
            selected={selectedTasks.includes(index)} busy={disabled} retrying={retryingTask === index}
            onSelect={(value) => onTaskSelection(index, value)}
            onRetry={failures.length > 1 && task.state === "failed" ? () => onRetryTask(index) : undefined} />)}
        </Field>}
      </>}
      {draft.kind === "hub.binding" && <HubReviewDetails {...{ draft, theme, t }} showPrompt={expanded} />}
      {draft.kind === "bot.edit" && <BotChanges {...{ draft, theme, t }} />}
      {"skill" in draft && <SkillContent {...{ draft, theme, t }} />}
      {draft.kind === "skill.manage" && <SkillManagement {...{ draft, theme, t }} />}
      {draft.kind === "task.change" && <>
        <View style={{ ...row, flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
          {!expanded && timing && <Field theme={theme} label={t("reviewCadence")}><ModalText theme={theme}>{timing}</ModalText></Field>}
          <Field theme={theme} label={t("reviewPermissionMode")}><ModalText theme={theme}>{permission}</ModalText></Field>
        </View>
        {expanded && <TaskChangeContent {...{ draft, theme, t }} />}
      </>}
    </ScrollView>}
    {(draft || error || changed || onRetry) && <View testID="paseo-bots-review-footer" style={{
      paddingHorizontal: 12, paddingBottom: 10, borderTopWidth: showBody ? 1 : 0, borderColor: theme.colors.border,
    }}>
      {changed && <ModalText theme={theme} muted>{t("reviewRecheck")}</ModalText>}
      <Status theme={theme} text={error} />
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
