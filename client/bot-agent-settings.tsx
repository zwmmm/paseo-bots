import { useState, type ReactNode } from "react";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Pressable, Switch, View } from "react-native";
import type { BotAgentConfig } from "../shared/bots";
import { agentChoices, modelThinking, providerLabel, useAgentOptions, useAgentProviders } from "./agent-options";
import type { AssistantData } from "./data";
import { Button, ModalLoading, ModalText, row, useUiMetrics, type Theme } from "./ui";

type Choice = { value: string; label: string };
type SelectField = { key: string; label: string; value: string; choices: Choice[]; change(value: string): void; disabled?: boolean };
type ToggleField = { key: string; label: string; toggle: boolean; change(value: boolean): void };
type ControlField = SelectField | ToggleField;

export function agentConfigSummary(config: BotAgentConfig | null | undefined, hostDefault: string) {
  return config ? [providerLabel(config.provider), config.model, config.thinkingOptionId, config.modeId].filter(Boolean).join(" · ") : hostDefault;
}

export function BotAgentSettings({ theme, data, id, hostId, config, onChange, pending = data.pending }: {
  theme: Theme; data: AssistantData; id?: string; hostId?: string; config?: BotAgentConfig | null;
  onChange(value: BotAgentConfig | null): void; pending?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<string>();
  const { t } = data;
  const { target } = useUiMetrics();
  const providers = useAgentProviders(data, expanded, hostId, id);
  const available = providers.data ?? [];
  const provider = config?.provider ?? "";
  const providerChoices = provider && !available.includes(provider) ? [provider, ...available] : available;
  const options = useAgentOptions(data, expanded, config ?? (available[0] ? { provider: available[0] } : undefined), hostId, id);
  const { models = [], modes = [], controls, options: effective } = options.data ?? {};
  const fallback = { value: "", label: t("agentDefault") };
  const disabled = !config || pending;
  const thinking = modelThinking(models, config?.model);
  const fields: ControlField[] = [
    { key: "provider", label: t("botProvider"), value: provider,
      choices: [{ value: "", label: t("hostDefault") }, ...providerChoices.map((value) => ({ value, label: providerLabel(value) }))],
      disabled: pending || !providers.isSuccess,
      change: (value: string) => onChange(value ? { provider: value } : null) },
    { key: "model", label: t("scheduleModel"), value: config?.model ?? "", choices: [fallback, ...agentChoices(models)],
      disabled: disabled || !models.length,
      change: (model: string) => config && onChange({ ...config, model: model || undefined, thinkingOptionId: undefined, options: undefined }) },
    { key: "thinking", label: t("scheduleThinking"), value: config?.thinkingOptionId ?? "", choices: [fallback, ...agentChoices(thinking)],
      disabled: disabled || !thinking.length,
      change: (thinkingOptionId: string) => config && onChange({ ...config, thinkingOptionId: thinkingOptionId || undefined }) },
    { key: "mode", label: t("schedulePermissions"), value: config?.modeId ?? "", choices: [fallback, ...agentChoices(modes)],
      disabled: disabled || !modes.length,
      change: (modeId: string) => config && onChange({ ...config, modeId: modeId || undefined }) },
  ];
  if (config) {
    for (const control of controls ?? []) {
      const value = config.options?.[control.key] ?? effective?.[control.key] ?? control.defaultValue;
      function update(option: string | boolean) {
        onChange({ ...config!, options: { ...config!.options, [control.key]: option } });
      }
      const key = "option:" + control.key;
      fields.push(control.type === "toggle" ? { key, label: control.label, toggle: value === true, change: update }
        : { key, label: control.label, value: typeof value === "string" ? value : "", choices: control.choices,
          disabled: pending || !control.choices.length, change: update });
    }
  }
  const hint = modes.find(({ id }) => id === config?.modeId)?.description;
  const failed = providers.isError || (Boolean(config) && (options.isError || (options.isSuccess && !controls)));
  const loading = providers.isPending || (Boolean(config) && options.isPending);
  return <View style={{ gap: 8 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={() => { setExpanded(!expanded); setOpen(undefined); }}
      style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
        ...row, minHeight: target, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1,
        borderColor: theme.colors.border, backgroundColor: pressed || hovered ? theme.colors.surface1 : theme.colors.surface0,
      })}>
      <Icon name="SlidersHorizontal" size={15} color={theme.colors.foregroundMuted} />
      <ModalText theme={theme} strong>{t("botAdvanced")}</ModalText>
      <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
        <ModalText theme={theme} muted size="caption" numberOfLines={1}>{agentConfigSummary(config, t("hostDefault"))}</ModalText>
      </View>
      <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={15} color={theme.colors.foregroundMuted} />
    </Pressable>
    {expanded && <>
      <View style={{ gap: 10 }}>
        {Array.from({ length: Math.ceil(fields.length / 2) }, (_, index) => <View key={index}
          style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          {fields.slice(index * 2, index * 2 + 2).map((field) => <View key={field.key} style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <ModalText theme={theme} strong size="caption">{field.label}</ModalText>
            {"toggle" in field ? <View style={{ minHeight: target, justifyContent: "center", alignItems: "flex-start" }}>
              <Switch value={field.toggle} disabled={pending} onValueChange={field.change} accessibilityLabel={field.label}
                trackColor={{ false: theme.colors.surface2, true: theme.colors.accent }} />
            </View> : <AgentSelect {...{ field, theme }} expanded={open === field.key}
              onToggle={() => setOpen(open === field.key ? undefined : field.key)} onClose={() => setOpen(undefined)} />}
          </View>)}
          {fields.length % 2 === 1 && index * 2 + 1 === fields.length && <View style={{ flex: 1 }} />}
        </View>)}
      </View>
      {loading && <ModalLoading theme={theme} label={t("loading")} />}
      {failed && <View style={{ ...row, flexWrap: "wrap" }}>
        <ModalText theme={theme} muted size="caption">{t("botOptionsUnavailable")}</ModalText>
        <Button theme={theme} label={t("retry")} outline onPress={() => {
          void providers.refetch();
          if (config) void options.refetch();
        }} />
      </View>}
      {hint && <ModalText theme={theme} muted size="caption">{hint}</ModalText>}
      <ModalText theme={theme} muted size="caption">{t("botScheduleDefaults")}</ModalText>
    </>}
  </View>;
}

function AgentSelect({ theme, field, expanded, onToggle, onClose }: {
  theme: Theme; field: SelectField; expanded: boolean; onToggle(): void; onClose(): void;
}) {
  const { target } = useUiMetrics();
  const label = field.choices.find(({ value }) => value === field.value)?.label ?? (field.value || "—");
  const line = (text: string): ReactNode => <View style={{ flex: 1, minWidth: 0 }}>
    <ModalText theme={theme} numberOfLines={1}>{text}</ModalText>
  </View>;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={field.label} accessibilityValue={{ text: label }}
      accessibilityState={{ expanded, disabled: field.disabled }} disabled={field.disabled} onPress={onToggle}
      style={{ ...row, minHeight: target, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1,
        borderColor: theme.colors.border, backgroundColor: theme.colors.surface0, opacity: field.disabled ? 0.55 : 1 }}>
      {line(label)}
      <Icon name="ChevronsUpDown" size={13} color={theme.colors.foregroundMuted} />
    </Pressable>
    {expanded && !field.disabled && <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled"
      style={{ maxHeight: 180, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6, backgroundColor: theme.colors.surface0 }}>
      {field.choices.map((item) => <Pressable key={item.value} accessibilityRole="button"
        accessibilityState={{ selected: field.value === item.value }}
        onPress={() => { if (item.value !== field.value) field.change(item.value); onClose(); }}
        style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
          ...row, minHeight: target, paddingHorizontal: 8, backgroundColor: hovered || pressed ? theme.colors.surface1 : "transparent",
        })}>
        {line(item.label)}
        {field.value === item.value && <Icon name="Check" size={13} color={theme.colors.accent} />}
      </Pressable>)}
    </ScrollView>}
  </>;
}
