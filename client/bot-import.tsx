import { Fragment, useId, useRef, useState } from "react";
import { ExternalLink, Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { AssistantData } from "./data";
import { botMarkets } from "./strings";
import { ActionBar, Button, Field, ModalText, Status, UiMetrics, row, useUiMetrics, type Theme } from "./ui";

export function AddBotMenu({ theme, t, compact, onCreate, onImport }: {
  theme: Theme; t: AssistantData["t"]; compact: boolean; onCreate(): void; onImport(): void;
}) {
  return <UiMetrics compact={compact}>
    <View style={{ minWidth: 176, padding: 4, gap: 2 }}>
      <MenuItem theme={theme} label={t("newBot")} icon="Plus" onPress={onCreate} />
      <MenuItem theme={theme} label={t("importBotMenu")} icon="Link" onPress={onImport} />
    </View>
  </UiMetrics>;
}

function MenuItem({ theme, label, icon, onPress }: { theme: Theme; label: string; icon: string; onPress(): void }) {
  const { fontFamily, fontSize, target } = useUiMetrics();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
      ...row, paddingHorizontal: 8, minHeight: target, borderRadius: 6,
      backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
    })}>
    <Icon name={icon} color={theme.colors.foregroundMuted} size={16} />
    <Text style={{ color: theme.colors.foreground, fontFamily, fontSize }}>{label}</Text>
  </Pressable>;
}

const errorMessages = [
  ["BOT_IMPORT_INVALID_LINK", "botImportInvalidLink"],
  ["BOT_IMPORT_UNSUPPORTED_SOURCE", "botImportUnsupportedSource"],
  ["BOT_IMPORT_INVALID_OCTOP_LINK", "botImportInvalidOctopLink"],
  ["BOT_IMPORT_INVALID_OPENBOT_LINK", "botImportInvalidOpenBotLink"],
  ["BOT_IMPORT_DOWNLOAD_FAILED", "botImportDownloadFailed"],
  ["BOT_IMPORT_INVALID_PACKAGE", "botImportInvalidPackage"],
  ["BOT_IMPORT_SAVE_FAILED", "botImportSaveFailed"],
] as const;

export function BotImportDialog({ theme, data: { call, t }, onClose, onImported }: {
  theme: Theme; data: Pick<AssistantData, "call" | "t">; onClose(): void; onImported(): void;
}) {
  const [link, setLink] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const descriptionId = useId();
  const toast = useToast();
  const { inset } = useUiMetrics();

  async function submit() {
    if (inFlight.current || !link.trim()) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const { bot } = await call({ op: "import", link: link.trim() });
      if (!bot) throw new Error();
      onClose();
      onImported();
      toast.show(t("botImported", { name: bot.name }), { variant: "success" });
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : "";
      const message = errorMessages.find(([key]) => key === code)?.[1];
      setError(t(message ?? "botImportFailed"));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function close() {
    if (!inFlight.current) onClose();
  }

  return <Modal open title={t("importBotTitle")} onOpenChange={(open) => { if (!open) close(); }}>
    <Modal.Content contentContainerStyle={{ paddingHorizontal: inset, paddingVertical: 16, gap: 12 }}>
      <View style={{ gap: 8 }}>
        <Field theme={theme} label={t("botDownloadLink")} placeholder={t("botDownloadPlaceholder")} value={link}
          onChangeText={(value) => { setLink(value); setError(""); }} code autoFocus editable={!pending}
          keyboardType="url" maxLength={2048} onSubmitEditing={submit} invalid={Boolean(error)} icon="Link"
          describedBy={error ? descriptionId : undefined} hideLabel />
        {error && <View nativeID={descriptionId}><Status theme={theme} text={error} /></View>}
      </View>
      <ActionBar leading={
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {botMarkets.map(({ url, label, name }, index) => <Fragment key={url}>
            {index > 0 && <View aria-hidden><ModalText theme={theme} size="caption" muted>{t("marketSeparator")}</ModalText></View>}
            <ExternalLink href={url} accessibilityLabel={t(label)}>
              <ModalText theme={theme} size="caption" muted>
                <Text style={{ textDecorationLine: "underline" }}>{t(name)}</Text>
              </ModalText>
            </ExternalLink>
          </Fragment>)}
        </View>
      }>
        <Button theme={theme} outline label={t("cancel")} disabled={pending} onPress={close} />
        <Button theme={theme} label={t(pending ? "importingBot" : "importBot")} primary busy={pending}
          disabled={!link.trim()} onPress={submit} />
      </ActionBar>
    </Modal.Content>
  </Modal>;
}
