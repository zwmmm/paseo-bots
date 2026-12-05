import { useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { textDiff } from "./review-content";
import { messages } from "./strings";
import { ModalText, useUiMetrics, type Theme } from "./ui";

export function ReviewTextDiff({ before, after, theme, title, testID, lineNumbers = true }: {
  before?: string; after: string; theme: Theme; title?: string; testID?: string; lineNumbers?: boolean;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const { monoFontFamily, codeFontSize: fontSize } = useUiMetrics();
  const rows = useMemo(() => before === undefined ? null : textDiff(before, after), [before, after]);
  const maxLine = rows?.reduce((max, row) => row.kind === "gap" ? max : Math.max(max, row.before ?? 0, row.after ?? 0), 0) ?? 0;
  const code = {
    fontFamily: monoFontFamily,
    fontSize, lineHeight: Math.ceil(fontSize * 1.5),
  };
  const lineNumber = {
    ...code, width: Math.ceil(fontSize * 0.65 * String(maxLine).length) + 8,
    textAlign: "right" as const, color: colors.foregroundMuted,
  };

  return <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8,
    backgroundColor: colors.surface0, overflow: "hidden" }}>
    {title && <View style={{ paddingVertical: 8, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: colors.border }}>
      <ModalText theme={theme} muted size="caption">{title}</ModalText>
    </View>}
    {rows === null ? <View style={{ padding: 12 }}><Markdown>{after}</Markdown></View> :
      <View testID={testID}>
        {rows.map((row, index) => {
          if (row.kind === "gap") return <Text key={index} accessibilityLabel={t("reviewUnchangedLines")}
            style={{ ...code, paddingHorizontal: 12, color: colors.foregroundMuted, backgroundColor: colors.surface1 }}>⋯</Text>;
          const added = row.kind === "add";
          const changed = row.kind !== "context";
          const tint = added ? colors.statusSuccess : colors.statusDanger;
          return <View key={index} style={{ flexDirection: "row", paddingHorizontal: 8, paddingVertical: 2 }}>
            {changed && <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0,
              backgroundColor: tint, opacity: 0.15 }} />}
            <View aria-hidden style={{ flexDirection: "row", borderRightWidth: 1, borderColor: colors.border }}>
              {lineNumbers && <>
                <Text style={lineNumber}>{row.before}</Text>
                <Text style={lineNumber}>{row.after}</Text>
              </>}
              <Text style={{ ...code, width: fontSize * 1.5, textAlign: "center", color: tint }}>
                {changed ? added ? "+" : "−" : ""}
              </Text>
            </View>
            <Text selectable accessibilityLabel={changed ? `${t(added ? "reviewAdded" : "reviewRemoved")}: ${row.text}` : undefined}
              style={{ ...code, flex: 1, minWidth: 0, paddingLeft: 8, color: colors.foreground }}>{row.text}</Text>
          </View>;
        })}
      </View>}
  </View>;
}
