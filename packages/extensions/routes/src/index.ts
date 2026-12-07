// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-routes: routes and stops in the editor, as a built-in
// extension against the same interface as the others. Commands over the
// document's stop and route operations, a panel (Svelte) to work with them,
// editing the path on the canvas (a tool), and jumps to a stop along its
// transition.
// A viewer imports "@galatsa/extension-routes/view", which has only the
// viewing part (its identity; the texts are the editing part's): playing
// routes is the player's. See
// docs/adr/0013-routes-and-stops.md.

// The editor's Svelte binding for custom panels (CustomPanelViews.svelte).
import type { PanelProps } from "@galatsa/editor";
import { messageKey } from "@galatsa/extension-api";
import {
  defineEditExtension,
  elementFacts,
  type EditExtension,
} from "@galatsa/extension-api/editing";
import type { Component } from "svelte";
import { ROUTES, routesCommands } from "./commands.ts";
import { pathTool } from "./path-tool.ts";
import RoutesPanel from "./RoutesPanel.svelte";
import StopPanel from "./StopPanel.svelte";
import ScreenSizePanel from "./ScreenSizePanel.svelte";
import TextSizesPanel from "./TextSizesPanel.svelte";
import { TEXT_TYPE } from "@galatsa/extension-text/view";
import { routesMessages } from "./messages/index.ts";
import { routesViewExtension } from "./view.ts";

export {
  FRAME_COMMAND,
  FRAME_STOP_PADDING,
  NEW_FRAMES_AS_SLIDES_SETTING,
  newFramesAsSlides,
  PATH_TOOL,
  PRESENT_GROUP,
  ROUTES,
  ROUTES_PANEL,
  SCREEN_SIZE_PANEL,
  STOP_PANEL,
  TEXT_SIZES_PANEL,
  routeTextSizes,
  type EqualizeArgs,
  listedBuilds,
  routesCommandEnabled,
  slideHolding,
  textChange,
  type AddedStop,
  type AddRouteArgs,
  type AreaArgs,
  type BuildArgs,
  type MoveBuildArgs,
  type OneAtATimeArgs,
  type ElementsArgs,
  type EntryArgs,
  type PointArgs,
  type ZoomArgs,
  type GoToArgs,
  type MoveVisitArgs,
  type NotesArgs,
  type SpeedArgs,
  type PlaceArgs,
  type PresentArgs,
  type RenameRouteArgs,
  type RenameStopArgs,
  type RouteArgs,
  type ScreenFormatArgs,
  type StopArgs,
  type VisibilityArgs,
  type VisitArgs,
} from "./commands.ts";
export {
  browserJumpEnvironment,
  jumpTo,
  planJump,
  stopJump,
  type FrameScheduler,
  type JumpEnvironment,
} from "./jump.ts";
export {
  cameraForRegion,
  entryOrder,
  indexAfter,
  isLiveRoute,
  isLiveStop,
  liveStops,
  moveIndex,
  readRoutes,
  regionOf,
  resolverOf,
  routesUsing,
  screenOf,
  viewOfCamera,
  type StopsAndRoutes,
} from "./model.ts";
export {
  KNOB_OFFSET,
  dragDistance,
  knobPoint,
  markPoint,
  STACK_STEP,
  MARK,
  pathTool,
  plusPoint,
  REMOVE_DISTANCE,
  resized,
  startPathTool,
  targetAt,
  type PathTarget,
} from "./path-tool.ts";
export {
  pathPicture,
  pictureOf,
  type PathPicture,
  type PictureArea,
  type PictureSlide,
} from "./picture.ts";
export {
  aspectOf,
  DEFAULT_SCREEN_FORMAT,
  isScreenFormat,
  SCREEN_FORMAT_SETTING,
  SCREEN_FORMATS,
  screenFormatOf,
  type ScreenFormat,
} from "./format.ts";
export {
  buildsOf,
  dropPlace,
  dropTarget,
  followsLabel,
  gapAt,
  slidesOf,
  slidesOutside,
  slideThumbnail,
  stopLabel,
  thumbnailSize,
  type BuildItem,
  type SlideItem,
} from "./panel-model.ts";
export {
  isStopSpeed,
  speedOfTransition,
  STOP_SPEEDS,
  transitionForSpeed,
  type StopSpeed,
} from "./speed.ts";
export {
  choose,
  currentChoice,
  storedChoice,
  watchChoice,
  type RouteChoice,
} from "./state.ts";
export {
  SAME_SIZE,
  SLIDE_POINTS,
  equalizing,
  sameSize,
  scaledTextData,
  textSizes,
  textStyleSizes,
  usualSize,
  type SizeChange,
  type StyleSizes,
  type TextAppearance,
  type TextOccurrence,
  type TextSizes,
} from "./text-sizes.ts";
export {
  screenSizeView,
  shownPoints,
  textSizesView,
  type ScreenSizeRow,
  type ScreenSizeView,
  type SizeRow,
  type StyleGroup,
  type TextSizesView,
} from "./text-sizes-panel.ts";
export { routesMessages };
export { ROUTES_EXTENSION, routesViewExtension } from "./view.ts";

const panelView: Component<PanelProps> = RoutesPanel;
const stopView: Component<PanelProps> = StopPanel;
const textSizesView: Component<PanelProps> = TextSizesPanel;
const screenSizeView: Component<PanelProps> = ScreenSizePanel;

export const routesExtension: EditExtension = defineEditExtension({
  view: routesViewExtension,
  // The texts are the editor's only: a viewer shows none of them.
  messages: [routesMessages],
  contributes: {
    commands: routesCommands,
    panels: [
      {
        name: "routes",
        label: messageKey(routesMessages, "panel"),
        icon: "route",
        quick: true,
        location: "side",
        side: "start",
        content: { kind: "custom", binding: "svelte", view: panelView },
        commands: [
          ROUTES.addRoute,
          ROUTES.renameRoute,
          ROUTES.deleteRoute,
          ROUTES.addStopFromView,
          ROUTES.addStopsFromElements,
          ROUTES.addOverview,
          ROUTES.addVisit,
          ROUTES.moveVisit,
          ROUTES.removeVisit,
          ROUTES.moveBuild,
          ROUTES.removeBuild,
          ROUTES.editPath,
          ROUTES.setNewFramesAsSlides,
          ROUTES.goToStop,
          ROUTES.setScreenFormat,
          ROUTES.toggleTextSizes,
        ],
      },
      {
        // The chosen slide, under the properties of the selection.
        name: "slide",
        label: messageKey(routesMessages, "selected-stop"),
        quick: true,
        location: "side",
        side: "end",
        content: { kind: "custom", binding: "svelte", view: stopView },
        commands: [
          ROUTES.renameStop,
          ROUTES.setStopNotes,
          ROUTES.setStopSpeed,
          ROUTES.setVisibility,
          ROUTES.updateStopView,
          ROUTES.copyStopForRoute,
          ROUTES.deleteStop,
          ROUTES.goToStop,
        ],
      },
      {
        // How large the selected text is on the screen (docs/adr/0061),
        // under its properties while it is the one selected.
        name: "screen-size",
        label: messageKey(routesMessages, "screen-size"),
        quick: true,
        location: "side",
        side: "end",
        visible: (ctx) => {
          const ids = ctx.services.selection.get();
          if (ids.length !== 1) return false;
          try {
            return elementFacts(ctx, ids[0]!).type === TEXT_TYPE;
          } catch {
            return false;
          }
        },
        content: { kind: "custom", binding: "svelte", view: screenSizeView },
      },
      {
        // The text sizes of the path (docs/adr/0061), in the properties
        // column while it is open.
        name: "text-sizes",
        label: messageKey(routesMessages, "text-sizes"),
        location: "side",
        content: { kind: "custom", binding: "svelte", view: textSizesView },
        commands: [ROUTES.equalizeTextSizes, ROUTES.goToStop],
      },
    ],
    tools: [pathTool],
  },
});
