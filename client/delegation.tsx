import { useQuery } from "@tanstack/react-query";
import { useComposer, useRpc, useTranslation, type PluginComposerItemProps, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { z } from "zod";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, View, type PressableStateCallbackType } from "react-native";
import { BOT_METADATA_KEY } from "../shared/bots";
import { botDelegationSearch, changeDraftDelegation, DELEGATION_BOT_KEY, DELEGATION_SELECTION_KEY, delegationPrefix, delegationSelection, delegationStarted, draftDelegationPrefix } from "../shared/delegation";
import { messages } from "./strings";
import { Button, Input, ModalLoading, ModalText, Status, UiMetrics, row, useUiMetrics, wrapRow } from "./ui";

export function DelegationComposerItem(props: PluginComposerItemProps) {
  const composer = useComposer();
  if (composer.context !== "agent") return null;
  return <UiMetrics compact={props.layout.compact || props.layout.platform !== "web"}>
    <DelegationComposer {...props} composer={composer} />
  </UiMetrics>;
}

function DelegationComposer({ composer, theme, host, layout }: PluginComposerItemProps & { composer: ReturnType<typeof useComposer> }) {
  const { t } = useTranslation(messages);
  const { target } = useUiMetrics();
  const queryTargets = useRpc(botDelegationSearch);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [conflict, setConflict] = useState(false);
  const [selected, setSelected] = useState<z.infer<typeof delegationSelection>>();
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState(false);
  const identity = composer.agent.metadata[DELEGATION_BOT_KEY] ?? composer.agent.metadata[BOT_METADATA_KEY];
  const ownerId = typeof identity === "string" ? identity : undefined;
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["bot-delegation-targets", host.id, ownerId],
    queryFn: () => queryTargets({ hostId: host.id, ownerId }),
    enabled: open, retry: false, staleTime: 0,
  });
  const choices = data?.targets ?? [];
  const remembered = selected ?? delegationSelection.safeParse(composer.agent.metadata[DELEGATION_SELECTION_KEY]).data;
  const prefix = draftDelegationPrefix(composer.prompt, [...choices.map(({ name }) => name), ...(remembered ? [remembered.name] : [])]);
  const active = remembered && prefix === delegationPrefix(remembered.name) ? remembered.name : undefined;
  const emptyTask = active && !composer.prompt.slice(prefix?.length).trim();
  const search = filter.trim().toLocaleLowerCase();
  const visible = choices.filter(({ name, note }) => (name + " " + note).toLocaleLowerCase().includes(search));

  function close() {
    setOpen(false);
    setConflict(false);
    setSelectionError(false);
    setFilter("");
  }

  function focus() {
    requestAnimationFrame(() => void composer.focus().catch(() => undefined));
  }

  async function select(selection: z.infer<typeof delegationSelection>) {
    const draft = changeDraftDelegation(composer.prompt, prefix, Boolean(active), selection.name);
    if (draft === undefined) {
      setConflict(true);
      return;
    }
    setSelecting(true);
    setSelectionError(false);
    try {
      await composer.setMetadata({ [DELEGATION_SELECTION_KEY]: selection });
      if (draft !== composer.prompt) composer.setPrompt(draft);
      setSelected(selection);
      close();
      focus();
    } catch {
      setSelectionError(true);
    } finally {
      setSelecting(false);
    }
  }

  function remove() {
    const draft = changeDraftDelegation(composer.prompt, prefix, Boolean(active));
    if (draft === undefined) return;
    composer.setPrompt(draft);
    focus();
  }

  const picker = open && <>
    <Input theme={theme} autoFocus value={filter} onChangeText={setFilter}
      placeholder={t("delegationSearch")} accessibilityLabel={t("delegationSearch")} />
    {conflict && <Status theme={theme} text={t("delegationConflict")} />}
    {selectionError && <Status theme={theme} text={t("delegationUnavailable")} />}
    {isPending ? <ModalLoading theme={theme} label={t("loading")} /> : isError ? <>
      <Status theme={theme} text={t("delegationUnavailable")} />
      <Button theme={theme} label={t("delegationRetry")} onPress={() => void refetch()} />
    </> : !visible.length ? <ModalText theme={theme} muted>{t("delegationEmpty")}</ModalText>
      : visible.map(({ id, name, note, ambiguous }) => <Pressable key={id}
        accessibilityRole="button" accessibilityLabel={name + (ambiguous ? " · " + id.slice(0, 8) : "")}
        disabled={ambiguous || selecting} accessibilityState={{ disabled: ambiguous || selecting }} onPress={() => void select({ id, name })}
        style={({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => ({ minHeight: target, justifyContent: "center", borderRadius: 6, padding: 8,
          backgroundColor: pressed || hovered ? theme.colors.surface2 : theme.colors.surface0 })}>
        <ModalText theme={theme} strong muted={ambiguous}>{name}{ambiguous ? " · " + id.slice(0, 8) : ""}</ModalText>
        {(ambiguous || note) && <ModalText theme={theme} muted size="caption">{ambiguous ? t("delegationDuplicate") : note}</ModalText>}
      </Pressable>)}
  </>;

  return <>
    {active ? <View style={{ maxWidth: 178 }}><View style={{ ...row, maxWidth: 178, borderRadius: 8, borderWidth: 1,
      borderColor: theme.colors.border, backgroundColor: theme.colors.surface2, paddingStart: 8, gap: 6 }}>
      <Pressable onPress={() => open ? close() : setOpen(true)} accessibilityRole="button" accessibilityLabel={t("delegationTargetName", { name: active })}
        style={{ ...row, flexShrink: 1, gap: 6, minHeight: target }}>
        <Icon name="Bot" size={16} color={theme.colors.foregroundMuted} />
        <View style={{ minWidth: 0, flexShrink: 1 }}>
          <ModalText theme={theme} numberOfLines={1}>@{active}</ModalText>
          <ModalText theme={theme} size="caption" muted>{t("delegationTarget")}</ModalText>
        </View>
      </Pressable>
      <Button theme={theme} label={t("delegationRemove", { name: active })} icon="X" iconOnly onPress={remove} />
    </View>{emptyTask && <ModalText theme={theme} muted size="caption">{t("delegationTaskRequired")}</ModalText>}</View> : <Button theme={theme} label={t("delegationAdd")} icon="Bot" quiet onPress={() => open ? close() : setOpen(true)} />}
    {open && (layout.compact ? <View style={{ gap: 8, alignSelf: "stretch" }}>{picker}</View>
      : <Modal open title={t("delegationAdd")} onOpenChange={(next) => { if (!next && !selecting) close(); }}>
        <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }}>{picker}</Modal.Content>
      </Modal>)}

  </>;
}


export function DelegationStarted({ item, theme, layout, openRun }: PluginTimelineItemProps<z.infer<typeof delegationStarted>> & {
  openRun(agentId: string): void;
}) {
  const { t } = useTranslation(messages);
  return <UiMetrics compact={layout.compact || layout.platform !== "web"}>
    <View style={{ ...wrapRow, gap: 8, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface0, padding: 12 }}>
      <View style={{ ...row, flexShrink: 1, minWidth: 0 }}>
        <Icon name="Bot" size={16} color={theme.colors.foregroundMuted} />
        <ModalText theme={theme} strong>{t("delegationStarted", { name: item.data.name })}</ModalText>
      </View>
      <View style={{ marginStart: "auto" }}>
        <Button theme={theme} label={t("delegationViewRun")} icon="ArrowUpRight" onPress={() => openRun(item.data.agentId)} />
      </View>
    </View>
  </UiMetrics>;
}
