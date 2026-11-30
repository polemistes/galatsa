// SPDX-License-Identifier: GPL-3.0-or-later

// Comfort settings as the user stores them, the system's "reduce motion"
// setting, and the presenter's toggle during a presentation, combined into the
// ComfortSettings every transition gets. Environment-agnostic: the system
// setting is read through a matchMedia function the caller passes in.

import type { Json } from "@galatsa/core";
import {
  DEFAULT_COMFORT,
  messageKey,
  type ComfortSettings,
  type Label,
} from "@galatsa/extension-api";
import { transitionMessages } from "./messages/index.ts";

/**
 * Whether the camera may move: follow the system's setting, never move
 * (reduced motion), or move even if the system asks for reduced motion.
 */
export type MotionPreference = "system" | "reduce" | "allow";

const MOTION_PREFERENCES: readonly MotionPreference[] = ["system", "reduce", "allow"];

/** The comfort settings as the user stores them. */
export interface ComfortPreferences {
  readonly motion: MotionPreference;
  readonly durationScale: number;
}

export const DEFAULT_COMFORT_PREFERENCES: ComfortPreferences = {
  motion: "system",
  durationScale: DEFAULT_COMFORT.durationScale,
};

/** Bounds for the stored numbers. */
const BOUNDS = {
  durationScale: [0.25, 4],
} as const;

function readNumber(
  value: Json | undefined,
  [min, max]: readonly [number, number],
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Reads stored comfort preferences; total: anything that is not a valid value
 * becomes the default, and numbers are kept within their bounds.
 */
export function readComfortPreferences(value: Json): ComfortPreferences {
  const d = DEFAULT_COMFORT_PREFERENCES;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return d;
  const motion = value["motion"];
  return {
    motion: MOTION_PREFERENCES.find((m) => m === motion) ?? d.motion,
    durationScale: readNumber(
      value["durationScale"],
      BOUNDS.durationScale,
      d.durationScale,
    ),
  };
}

/**
 * The comfort settings for a transition. Reduced motion comes from, in order
 * of precedence: the presenter's toggle during a presentation (null when not
 * used), the user's preference, and the system's setting.
 */
export function resolveComfort(
  preferences: ComfortPreferences,
  systemReducedMotion: boolean,
  presenterReducedMotion: boolean | null = null,
): ComfortSettings {
  const fromPreference =
    preferences.motion === "system"
      ? systemReducedMotion
      : preferences.motion === "reduce";
  return {
    reducedMotion: presenterReducedMotion ?? fromPreference,
    durationScale: preferences.durationScale,
  };
}

/**
 * Whether reduced motion is on because the system asks for it: the user's
 * preference follows the system, and the system's setting is on. The editor
 * and the player say so when they cut or cross-fade for that reason, so a
 * jump is never left unexplained.
 */
export function reducedBySystem(
  preferences: ComfortPreferences,
  systemReducedMotion: boolean,
): boolean {
  return preferences.motion === "system" && systemReducedMotion;
}

/** The media query of the system's "reduce motion" setting. */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** The part of a browser's MediaQueryList this needs. */
export interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?(type: "change", listener: () => void): void;
  removeEventListener?(type: "change", listener: () => void): void;
}

export interface SystemMotionWatch {
  /** True if the system currently asks for reduced motion. */
  reduced(): boolean;
  /** Stops following the setting. */
  dispose(): void;
}

/**
 * Follows the system's "reduce motion" setting through `matchMedia` (the
 * browser's window.matchMedia; undefined where there is none), calling
 * `onChange` when it changes. Where it cannot be read it counts as off.
 */
export function watchSystemReducedMotion(
  matchMedia: ((query: string) => MediaQueryListLike) | undefined,
  onChange: (reduced: boolean) => void,
): SystemMotionWatch {
  let list: MediaQueryListLike | undefined;
  try {
    list = matchMedia?.(REDUCED_MOTION_QUERY);
  } catch {
    list = undefined;
  }
  if (!list) return { reduced: () => false, dispose: () => {} };
  const media = list;
  const listener = () => onChange(media.matches);
  media.addEventListener?.("change", listener);
  return {
    reduced: () => media.matches,
    dispose: () => media.removeEventListener?.("change", listener),
  };
}

/** Labels for a settings view of the comfort preferences and the presenter's toggle. */
export const COMFORT_LABELS: {
  readonly motion: Label;
  readonly motionSystem: Label;
  readonly motionReduce: Label;
  readonly motionAllow: Label;
  readonly presenterToggle: Label;
  readonly durationScale: Label;
} = {
  motion: messageKey(transitionMessages, "comfort.motion"),
  motionSystem: messageKey(transitionMessages, "comfort.motion.system"),
  motionReduce: messageKey(transitionMessages, "comfort.motion.reduce"),
  motionAllow: messageKey(transitionMessages, "comfort.motion.allow"),
  presenterToggle: messageKey(transitionMessages, "comfort.presenter-toggle"),
  durationScale: messageKey(transitionMessages, "comfort.duration-scale"),
};
