import { Platform } from "react-native";
import type { ReviewAnchor } from "./review-position";

const settingsKey = "@paseo:app-settings";
type WebTypographyStorage = {
  localStorage?: { getItem(key: string): string | null };
};

const nativeTypography = {
  fontFamily: undefined as string | undefined,
  fontSize: 15,
  monoFontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  codeFontSize: 12,
};
const webTypography = {
  fontFamily: "var(--paseo-ui-font, system-ui)",
  fontSize: 14,
  monoFontFamily: "monospace",
  codeFontSize: 12,
};
const typographyListeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let savedSettings: string | null = null;
let typography = webTypography;

function fontSize(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function getUiTypography() {
  if (Platform.OS !== "web") return nativeTypography;
  let raw: string | null = null;
  try {
    raw = (globalThis as unknown as WebTypographyStorage).localStorage?.getItem(settingsKey) ?? null;
  } catch { /* Use the host defaults when storage is unavailable. */ }
  if (raw !== savedSettings) {
    savedSettings = raw;
    try {
      const settings = JSON.parse(raw ?? "{}");
      const monoFontFamily = typeof settings?.monoFontFamily === "string" ? settings.monoFontFamily.trim() : "";
      typography = {
        ...webTypography,
        fontSize: fontSize(settings?.uiBaseFontSize, webTypography.fontSize, 10, 21),
        monoFontFamily: monoFontFamily || webTypography.monoFontFamily,
        codeFontSize: fontSize(settings?.codeFontSize, webTypography.codeFontSize, 9, 22),
      };
    } catch {
      typography = webTypography;
    }
  }
  return typography;
}

export function subscribeToUiTypography(listener: () => void) {
  if (Platform.OS !== "web") return () => {};
  typographyListeners.add(listener);
  // Paseo writes settings in this window. The browser's storage event only fires in other windows.
  if (timer === undefined) {
    let previous = getUiTypography();
    timer = setInterval(() => {
      const next = getUiTypography();
      if (next === previous) return;
      previous = next;
      for (const notify of typographyListeners) notify();
    }, 250);
  }
  return () => {
    typographyListeners.delete(listener);
    if (!typographyListeners.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

type WebAnchorElement = {
  parentElement: WebAnchorElement | null;
  getBoundingClientRect(): { left: number; top: number; bottom: number; width: number; height: number };
  closest(selector: string): WebAnchorElement | null;
  querySelectorAll(selector: string): Iterable<WebAnchorElement>;
};

export function readComposerAnchor(marker: unknown): ReviewAnchor | null {
  if (Platform.OS !== "web") return null;
  const icon = marker as WebAnchorElement | null;
  const pill = icon?.closest('button, [role="button"]') ?? icon?.closest('[data-testid="composer-track-scroll"]');
  if (!pill) return null;
  const { bottom, height } = pill.getBoundingClientRect();
  if (height <= 0) return null;
  let pane = icon?.parentElement;
  while (pane) {
    const composers = [...pane.querySelectorAll('[data-testid="message-input-root"]')]
      .map((node) => node.getBoundingClientRect()).filter(({ width, height }) => width > 0 && height > 0);
    if (composers.length > 1) return null;
    if (composers.length === 1) {
      const [{ left, width }] = composers;
      return { left, width, bottom, boundaryTop: Math.max(0, pane.getBoundingClientRect().top) };
    }
    pane = pane.parentElement;
  }
  return null;
}

type WebPopover = {
  closest(selector: string): WebPopover | null;
  matches(selector: string): boolean;
  parentElement: WebPopover | null;
  querySelector(selector: string): WebPopover | null;
  style: { position: string; margin: string; top: string; right: string };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  showPopover?(): void;
  hidePopover?(): void;
};

type ComposerTrigger = {
  closest(selector: string): ComposerTrigger | null;
  addEventListener(type: "click", listener: (event: { stopPropagation(): void }) => void, capture: boolean): void;
  removeEventListener(type: "click", listener: (event: { stopPropagation(): void }) => void, capture: boolean): void;
};

function reviewModalRoot(preview: WebPopover) {
  const dialog = preview.closest('[aria-modal="true"]');
  const focusTrap = dialog?.parentElement?.parentElement;
  // The Web Modal's full-screen focus trap also intercepts clicks during exit.
  return focusTrap?.querySelector(':scope > [role="presentation"][tabindex]') ? focusTrap : dialog ?? preview;
}

export function setReviewModalInert(panel: unknown, inert: boolean) {
  if (Platform.OS !== "web" || !panel) return;
  const modal = reviewModalRoot(panel as WebPopover);
  if (inert) modal.setAttribute("inert", "");
  else modal.removeAttribute("inert");
}

export function allowReviewReopen(marker: unknown, reopen: () => void) {
  if (Platform.OS !== "web") return;
  const trigger = (marker as ComposerTrigger | null)?.closest('button, [role="button"]');
  // The host action's spinner replaces the pill icon that owns this overlay.
  const reverse = (event: { stopPropagation(): void }) => {
    event.stopPropagation();
    reopen();
  };
  trigger?.addEventListener("click", reverse, true);
  return () => trigger?.removeEventListener("click", reverse, true);
}

type MotionPreference = {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
};

export function webMotionPreference() {
  if (Platform.OS !== "web") return;
  const browser = globalThis as { matchMedia?: (query: string) => MotionPreference };
  return browser.matchMedia?.("(prefers-reduced-motion: reduce)");
}

export function showReviewAboveChat(panel: unknown) {
  if (Platform.OS !== "web") return;
  const element = panel as WebPopover | null;
  if (!element?.showPopover) return;
  element.setAttribute("popover", "manual");
  try {
    element.showPopover();
    Object.assign(element.style, { position: "fixed", margin: "0", top: "auto", right: "auto" });
  } catch {
    element.removeAttribute("popover");
  }
}

export function hideReviewAboveChat(panel: unknown) {
  if (Platform.OS !== "web") return;
  const element = panel as WebPopover | null;
  setReviewModalInert(element, true);
  if (element?.hidePopover && element.matches(":popover-open")) element.hidePopover();
}
