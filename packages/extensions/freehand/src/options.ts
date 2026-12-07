// SPDX-License-Identifier: GPL-3.0-or-later

// The drawing tools' choices (docs/adr/0062): the colour and width of the
// pen and the highlighter, the eraser's width, smoothing, and whether a
// pen's pressure counts. They belong to the person drawing, not to the
// presentation: user settings, remembered across sessions, not undo steps.
// Widths are screen pixels at the zoom a stroke is drawn at, as a shape's
// outline is (a stroke drawn zoomed in is thinner on the canvas).

import type { ColorValue } from "@galatsa/extension-api";
import { isColorValue } from "@galatsa/extension-api";
import type { UserSettingsService } from "@galatsa/extension-api/editing";
import {
  DEFAULT_COLOR,
  DEFAULT_HIGHLIGHT_COLOR,
  DEFAULT_SMOOTHING,
  FREEHAND_EXTENSION,
} from "./model.ts";

export const DRAWING_TOOLS = ["pen", "highlighter", "eraser"] as const;
export type DrawingTool = (typeof DRAWING_TOOLS)[number];

/** The three widths of quick mode, in screen pixels: thin, medium, thick. */
export const SIZES: { readonly [T in DrawingTool]: readonly [number, number, number] } = {
  pen: [2, 4, 8],
  highlighter: [12, 20, 32],
  eraser: [10, 24, 48],
};

/** The width a tool starts with: the middle one. */
export const DEFAULT_SIZE = 1;

/** The narrowest and widest free width, in screen pixels (advanced mode). */
export const MIN_WIDTH_PX = 0.5;
export const MAX_WIDTH_PX = 400;

export const PRESSURE_SETTING = `${FREEHAND_EXTENSION}.pressure`;
export const SMOOTHING_SETTING = `${FREEHAND_EXTENSION}.smoothing`;
export const colorSetting = (tool: DrawingTool): string =>
  `${FREEHAND_EXTENSION}.${tool}.color`;
export const widthSetting = (tool: DrawingTool): string =>
  `${FREEHAND_EXTENSION}.${tool}.width`;

export interface ToolOptions {
  readonly color: ColorValue;
  /** Screen pixels. */
  readonly width: number;
  readonly smoothing: number;
  /** A pen's pressure changes the width. */
  readonly pressure: boolean;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function isWidthPx(value: unknown): value is number {
  return finite(value) && value >= MIN_WIDTH_PX && value <= MAX_WIDTH_PX;
}

/** A tool's choices as the settings hold them, defaults for what they do not. */
export function toolOptions(
  settings: Pick<UserSettingsService, "get">,
  tool: DrawingTool,
): ToolOptions {
  const color = settings.get(colorSetting(tool));
  const width = settings.get(widthSetting(tool));
  const smoothing = settings.get(SMOOTHING_SETTING);
  return {
    color: isColorValue(color)
      ? color
      : tool === "highlighter"
        ? DEFAULT_HIGHLIGHT_COLOR
        : DEFAULT_COLOR,
    width: isWidthPx(width) ? width : SIZES[tool][DEFAULT_SIZE],
    smoothing:
      finite(smoothing) && smoothing >= 0 && smoothing <= 1
        ? smoothing
        : DEFAULT_SMOOTHING,
    pressure: settings.get(PRESSURE_SETTING) !== false,
  };
}

/**
 * What a change of the tools' panel stores: the setting and the value, or
 * null where the value does not fit. `size.<tool>` is one of the tool's
 * three widths.
 */
export function optionWrite(
  tool: DrawingTool,
  key: string,
  value: unknown,
): { key: string; value: ColorValue | number | boolean } | null {
  switch (key) {
    case "color":
      return tool !== "eraser" && isColorValue(value)
        ? { key: colorSetting(tool), value: value.toLowerCase() as ColorValue }
        : null;
    case `size.${tool}`:
      return (SIZES[tool] as readonly unknown[]).includes(value)
        ? { key: widthSetting(tool), value: value as number }
        : null;
    case "width":
      return isWidthPx(value) ? { key: widthSetting(tool), value } : null;
    case "smoothing":
      return tool !== "eraser" && finite(value) && value >= 0 && value <= 1
        ? { key: SMOOTHING_SETTING, value }
        : null;
    case "pressure":
      return tool === "pen" && typeof value === "boolean"
        ? { key: PRESSURE_SETTING, value }
        : null;
    default:
      return null;
  }
}
