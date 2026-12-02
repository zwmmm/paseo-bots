import { useQuery } from "@tanstack/react-query";
import { useHosts, usePaseo, useTranslation, type PluginClientContext, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, Markdown, Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Linking, View } from "react-native";
import type { z } from "zod";
import type { scheduledResult } from "../shared/bots";
import { useAssistantData } from "./data";
import { SchedulePermissionSettings } from "./schedule-agent";
import { messages } from "./strings";
import { Button, ModalText, UiMetrics, useUiMetrics, wrapRow } from "./ui";

type Props = PluginTimelineItemProps<z.infer<typeof scheduledResult>> & {
  openScreen: PluginClientContext["openScreen"];
};

export function ScheduledResult(props: Props) {
  const { item: { data }, theme, layout } = props;
  const { t } = useTranslation(messages);
  return <UiMetrics compact={layout.compact || layout.platform !== "web"}>
    {data.state === "completed" ? <View style={{ gap: 8, paddingVertical: 8 }}>
      <ModalText theme={theme} strong>{data.name || t("scheduleResult")}</ModalText>
      {data.text && <Markdown>{data.text}</Markdown>}
      {data.hubUrl && <HubActivity theme={theme} url={data.hubUrl} label={t("hubRunLink")} />}
    </View> : <ScheduleNotice {...props} />}
  </UiMetrics>;
}

function ScheduleNotice({ item: { data }, theme, host, openScreen }: Props) {
  const { t, locale } = useTranslation(messages);
  const { inset } = useUiMetrics();
  const paseo = usePaseo();
  const hostId = host.id;
  const connected = useHosts().some(({ serverId, status }) => serverId === hostId && status === "online");
  const assistant = useAssistantData();
  const [width, setWidth] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { botId, scheduleId, runAgentId, startedAt, permissionStopped } = data;
  const permission = data.state === "permission";
  const color = permission ? theme.colors.statusWarning : theme.colors.statusDanger;
  const wide = width >= 440;
  const runs = useQuery({
    queryKey: ["schedule-run-agent", hostId, runAgentId], enabled: connected && !permission && Boolean(runAgentId), retry: false,
    queryFn: async () => (await paseo.agents.ref(runAgentId!).refresh())?.agent ?? null,
  });
  const tasks = useQuery({
    queryKey: ["assistants", botId, "tasks", hostId], enabled: connected && permission && Boolean(botId && scheduleId), retry: false,
    queryFn: () => assistant.call({ op: "tasks", id: botId!, hostId, change: { action: "list" } }),
  });
  const findTask = (entries = tasks.data?.tasks) => entries?.find((task) => task.id === scheduleId && task.status !== "completed");
  const task = tasks.isSuccess ? findTask() : undefined;
  const time = startedAt && new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(startedAt));
  const action = connected && (permission ? botId && task?.agent : runAgentId && runs.isSuccess && runs.data);
  const reason = data.text.trim() || (permission ? t("schedulePermissionAction") : "");
  const state = permission ? (permissionStopped ? "scheduleRunPermission" : "schedulePermissionRequested") : "scheduleRunFailed";

  async function open() {
    if (permission) {
      const result = await tasks.refetch();
      if (result.isSuccess && findTask(result.data?.tasks)?.agent) {
        assistant.setError("");
        setSettingsOpen(true);
      }
    } else if (runAgentId) {
      const result = await runs.refetch();
      if (result.isSuccess && result.data) openScreen({ screenId: "open-chat", params: { agentId: runAgentId, serverId: hostId } });
    }
  }

  return <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={{
    borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0, padding: 16,
  }}>
    <View style={{ ...wrapRow, columnGap: 12, rowGap: 4 }}>
      <View style={{ minWidth: 0, flexShrink: 1 }}>
        <ModalText theme={theme} strong>{data.name || t("scheduleResult")}</ModalText>
      </View>
      <View style={wrapRow}>
        <Icon name={permission ? "CircleAlert" : "CircleX"} size={16} color={color} />
        <ModalText theme={theme} strong size="caption" color={color}>{t(state)}</ModalText>
      </View>
      {time && <View style={{ marginStart: wide ? "auto" : 0 }}><ModalText theme={theme} muted size="caption">{time}</ModalText></View>}
    </View>
    {(reason || action) && <View style={{ marginTop: 16, gap: 12, flexDirection: wide ? "row" : "column", alignItems: "flex-start" }}>
      <View style={{ gap: 4, minWidth: 0, alignSelf: "stretch", ...(wide && { flex: 1 }) }}>
        {reason && <ModalText theme={theme}>{reason}</ModalText>}
        {permissionStopped && <ModalText theme={theme} muted size="caption">{t("schedulePermissionsFuture")}</ModalText>}
      </View>
      {action && <View style={{ maxWidth: "100%" }}>
        <Button theme={theme} label={t(permission ? "viewSchedulePermissions" : "viewScheduleRun")}
          icon={permission ? "Settings2" : "ArrowUpRight"} disabled={tasks.isFetching || runs.isFetching}
          onPress={() => void open()} />
      </View>}
    </View>}
    {data.hubUrl && <HubActivity theme={theme} url={data.hubUrl} label={t("hubRunLink")} />}
    {settingsOpen && connected && botId && task?.agent && <Modal open title={t("schedulePermissions")}
      onOpenChange={(visible) => { if (!visible) setSettingsOpen(false); }}>
      <Modal.Content contentContainerStyle={{ paddingHorizontal: inset, paddingVertical: 20 }}>
        <SchedulePermissionSettings {...{ task, hostId, theme }} agent={task.agent} data={assistant} id={botId}
          onClose={() => setSettingsOpen(false)} />
      </Modal.Content>
    </Modal>}
  </View>;
}

function HubActivity({ theme, url, label }: { theme: Props["theme"]; url: string; label: string }) {
  return <View style={{ alignSelf: "flex-start" }}>
    <Button theme={theme} quiet label={label} icon="ExternalLink"
      onPress={() => void Linking.openURL(url).catch(() => undefined)} />
  </View>;
}
