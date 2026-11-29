/**
 * @embedpdf/plugin-stage: the coordinate core as a kernel plugin. One camera,
 * one scene and a flat settings bag cover viewport, scroll, zoom, pan and
 * spread. `contract.ts` · `model.ts` · `controller.ts` (services, read,
 * camera, navigation, settings, view) · `connect.ts` · `state.ts` ·
 * `stage.plugin.ts`.
 */
export { stagePlugin } from './stage.plugin';
export { stageState, type StageState } from './state';
export * from './contract';
export { createScrollHandler } from './scroll-handler';
export type { ScrollHandlerOptions } from './scroll-handler';
export { createZoomDragHandler } from './zoom-drag-handler';
export { DEFAULT_SETTINGS, DEFAULT_RESPONSIVE, settingsEqual } from './settings';
export { boxOf, matchesQuery, resolveResponsive } from './responsive';
export {
  PT_TO_CSS_PX,
  cameraToUserZoom,
  physicalDpr,
  userToCameraZoom,
  wheelZoomFactor,
} from './physical-scale';
export {
  SMOOTH_SCROLL_DISTANCE_FOR_MAX,
  SMOOTH_SCROLL_MAX_MS,
  SMOOTH_SCROLL_MIN_MS,
  smoothScrollDuration,
} from './motion';
