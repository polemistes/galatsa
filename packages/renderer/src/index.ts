// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/renderer: the Canvas 2D renderer. See docs/adr/0004-rendering-engine.md.

export * from "./renderer.ts";
export * from "./scene.ts";
export {
  type Viewport,
  type SpaceMap,
  type Matrix,
  spaceMap,
  elementMatrix,
  visibleRect,
} from "./transform.ts";
export {
  type ImageSource,
  type ImageLevel,
  type ImageCacheOptions,
  type ImageCacheStats,
  type DecoderKind,
  type Decoded,
  type DecodeFn,
  type Version,
  ImageCache,
  defaultDecoderKind,
  versionsOf,
  pickVersion,
  decodeSvg,
  svgAtSize,
  MAX_SCALABLE_SIDE,
  SVG_TYPE,
  IMAGE_BUDGET,
  imageBudgetFor,
} from "./images.ts";
export {
  type MediaAddress,
  type MediaFrame,
  type MediaFrames,
  type MediaPlayersOptions,
  type MediaSource,
  MediaPlayers,
  MediaUrls,
} from "./media.ts";
export { addressesOpen } from "./media-address.ts";
export { mediaMissing, mediaRefused, refuseMedia } from "./media-engine.ts";
export {
  type MediaAt,
  type MediaProbe,
  PROBE_TIMEOUT_MS,
  probeMedia,
} from "./media-probe.ts";
export {
  type MadePreview,
  type PreviewOptions,
  type ReduceOptions,
  makeImagePreviews,
  reduceImage,
  measureImage,
  previewSizes,
  PREVIEW_LARGEST,
  PREVIEW_MARGIN,
  PREVIEW_SMALLEST,
} from "./previews.ts";
export {
  type TextMeasurer,
  type FontFamilies,
  type Line,
  type LayoutFragment,
  RichTextLayout,
  DEFAULT_FAMILIES,
  DEFAULT_LINE_HEIGHT,
  BAR_BELOW_PX,
  FONT_STEPS,
  REFERENCE_SIZE,
  ladderSize,
  lineHeightOf,
  estimateMeasurer,
  canvasMeasurer,
} from "./text.ts";
export { DomTextEngine } from "./text-dom.ts";
export {
  type StoredLayout,
  LAYOUT_VERSION,
  StoredLayouts,
  layoutKey,
  readStoredLayout,
  storeLayout,
} from "./stored-layout.ts";
export {
  type FontWaiter,
  BUNDLED_FAMILIES,
  NO_WAIT,
  cssFamily,
  documentFontWaiter,
  fontStringFamily,
} from "./fonts.ts";
export {
  type AssetBytesSource,
  type DecodedCacheOptions,
  DECODE_TIMEOUT_MS,
  DecodedCache,
} from "./decoded.ts";
export {
  type DocumentFontState,
  DocumentFontFaces,
  pageFontFaces,
} from "./document-fonts.ts";
export {
  type RichText,
  type Paragraph,
  type TextRun,
  type ListKind,
  parseRichText,
  paragraphStyle,
  contentString,
  PARAGRAPH_ATTRIBUTES,
} from "./rich-text.ts";
export {
  type TextEdit,
  type TextEditKey,
  type TextEditOptions,
  type TextEditSession,
  type TextSelection,
  type TextEditFactory,
  type PlacedTextEditSession,
  domTextEditing,
  diffText,
  transformEdit,
} from "./text-edit.ts";
export { type Canvas2D } from "./canvas.ts";
export { SAFE_COORD } from "./path.ts";
export { detailFor, partOwner, BOX_BELOW_PX, REDUCED_BELOW_PX } from "./draw-context.ts";
export {
  type PictureUrls,
  type ThumbnailOptions,
  type ThumbnailRequest,
  type ThumbnailScheduler,
  type ThumbnailWatch,
  THUMBNAIL_MAX_WAIT,
  Thumbnails,
  browserThumbnailScheduler,
} from "./thumbnails.ts";
export { SvgCanvas, canvasTextWidth, parseFont, type TextWidth } from "./svg-canvas.ts";
