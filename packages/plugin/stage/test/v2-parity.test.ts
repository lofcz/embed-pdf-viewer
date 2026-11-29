import { describe, expect, it } from 'vitest';
import { toPageRef, type HostClock } from '@embedpdf/core';
import { createTestContext } from '@embedpdf/core/testing';
import { createStageController } from '../src/controller';
import type { StageConfig, StageHostCapability } from '../src/host-contract';
import { initialStageModel } from '../src/model';
import { PT_TO_CSS_PX } from '../src/physical-scale';

function harness(
  pageCount: number,
  config: StageConfig = {},
  opts: { skipViewport?: boolean; clock?: HostClock } = {},
) {
  const ctx = createTestContext({
    id: 'stage',
    clock: opts.clock,
    state: initialStageModel({ viewUnitsPerPoint: 1, ...config }),
    pages: Array.from({ length: pageCount }, (_, index) => ({
      ref: toPageRef(index + 1),
      size: { width: 600, height: 800 },
    })),
  });
  const stage: StageHostCapability = ctx.connect(createStageController(ctx, config));
  if (!opts.skipViewport) stage.setViewportSize({ width: 1000, height: 700 });
  return { ctx, stage };
}

function frameClock() {
  const frames: Array<(now: number) => void> = [];
  const clock: HostClock = {
    now: () => 0,
    after: () => () => {},
    nextFrame: (cb) => {
      frames.push(cb);
      return () => {};
    },
  };
  return { frames, clock };
}

describe('usePhysicalScaling', () => {
  it('off (default): user === effective, getDpr() is 1', () => {
    const { stage } = harness(3, { zoom: { level: 1 } });
    stage.setDevicePixelRatio(2);
    expect(stage.getDpr()).toBe(1);
    expect(stage.getZoomLevel()).toBeCloseTo(1);
    expect(stage.getUserZoomLevel()).toBeCloseTo(1);
    expect(stage.getSettings().usePhysicalScaling).toBe(false);
  });

  it('on: effective = user × (96/72) × dpr (viewUnitsPerPoint=1)', () => {
    const { stage } = harness(3, { zoom: { level: 1 }, usePhysicalScaling: true });
    stage.setDevicePixelRatio(2);
    expect(stage.getDpr()).toBeCloseTo(PT_TO_CSS_PX * 2);
    expect(stage.getUserZoomLevel()).toBeCloseTo(1);
    expect(stage.getZoomLevel()).toBeCloseTo(PT_TO_CSS_PX * 2);
  });

  it('fit modes stay in CSS-pixel space (unaffected by the physical factor)', () => {
    const { stage } = harness(3, { zoom: { mode: 'fit-width' }, usePhysicalScaling: true });
    const fit = (1000 - 2 * 24) / 600;
    expect(stage.getZoomLevel()).toBeCloseTo(fit, 4);
    stage.setDevicePixelRatio(2);
    expect(stage.getZoomLevel()).toBeCloseTo(fit, 4); // still CSS-fit
    expect(stage.getUserZoomLevel()).toBeCloseTo(fit / stage.getDpr(), 4);
    expect(stage.getZoomMode()).toBe('fit-width');
  });

  it('gesture commit stores user zoom so the next resolve does not double-apply', () => {
    const { stage } = harness(3, { zoom: { level: 1 }, usePhysicalScaling: true, bounded: false });
    stage.setDevicePixelRatio(2);
    const userBefore = stage.getUserZoomLevel();
    stage.beginGesture();
    stage.zoomAround({ x: 500, y: 350 }, 1.5);
    stage.endGesture();
    expect(stage.getZoomMode()).toBe('custom');
    expect(stage.getUserZoomLevel()).toBeCloseTo(userBefore * 1.5, 3);
    // stored intent is user-space: a refit must not multiply getDpr() again
    const effective = stage.getZoomLevel();
    stage.refit();
    expect(stage.getZoomLevel()).toBeCloseTo(effective, 4);
    expect(stage.getUserZoomLevel()).toBeCloseTo(userBefore * 1.5, 3);
  });
});

describe('numeric default zoom on load/resize', () => {
  it('applies a numeric default once the viewport becomes non-zero', () => {
    const { stage } = harness(3, { zoom: { level: 1.5 } }, { skipViewport: true });
    expect(stage.getZoomMode()).toBe('custom');
    stage.setViewportSize({ width: 1000, height: 0 }); // metrics still zero → not placed
    expect(stage.getCamera()).toEqual({ x: 0, y: 0, zoom: 1 });
    stage.setViewportSize({ width: 1000, height: 700 });
    expect(stage.getZoomMode()).toBe('custom');
    expect(stage.getZoomLevel()).toBeCloseTo(1.5);
    expect(stage.getUserZoomLevel()).toBeCloseTo(1.5);
  });

  it('resize keeps a numeric default — does not re-enter automatic', () => {
    const { stage } = harness(3, { zoom: { level: 1.25 } });
    expect(stage.getZoomMode()).toBe('custom');
    stage.setViewportSize({ width: 800, height: 600 });
    expect(stage.getZoomMode()).toBe('custom');
    expect(stage.getZoomLevel()).toBeCloseTo(1.25);
  });

  it('refit on a numeric zoom re-anchors, never switches to a fit mode', () => {
    const { stage } = harness(3, { zoom: { level: 0.8 } });
    stage.refit();
    expect(stage.getZoomMode()).toBe('custom');
    expect(stage.getZoomLevel()).toBeCloseTo(0.8);
  });

  it('fit/auto still re-resolves on resize', () => {
    const { stage } = harness(3, { zoom: { mode: 'fit-width' }, responsive: [] });
    const z1 = stage.getZoomLevel();
    stage.setViewportSize({ width: 500, height: 700 });
    expect(stage.getZoomMode()).toBe('fit-width');
    expect(stage.getZoomLevel()).not.toBeCloseTo(z1, 4);
    expect(stage.getZoomLevel()).toBeCloseTo((500 - 2 * 24) / 600, 4);
  });
});

describe('wheel zoomStep', () => {
  it('defaults to 0.1 and uses sign(deltaY), not raw deltaY', () => {
    const { stage } = harness(3, { zoom: { level: 1 }, bounded: false });
    expect(stage.getSettings().zoomStep).toBe(0.1);
    const z0 = stage.getZoomLevel();
    stage.wheelZoom({ x: 500, y: 350 }, 180); // large raw delta — still one 10% step
    expect(stage.getZoomLevel()).toBeCloseTo(z0 * 0.9, 4);
    const afterOut = stage.getZoomLevel();
    stage.wheelZoom({ x: 500, y: 350 }, -12); // tiny raw delta — still one 10% step in
    expect(stage.getZoomLevel()).toBeCloseTo(afterOut * 1.1, 4);
  });

  it('honors a configured zoomStep', () => {
    const { stage } = harness(3, { zoom: { level: 1 }, zoomStep: 0.25, bounded: false });
    stage.wheelZoom({ x: 500, y: 350 }, 1);
    expect(stage.getZoomLevel()).toBeCloseTo(0.75, 4);
  });
});

describe('smooth scroll max page distance + pre-warm', () => {
  it('jumps instantly and pre-warms when |Δpage| exceeds the cap', () => {
    const { frames, clock } = frameClock();
    const warmed: number[][] = [];
    const { stage } = harness(
      12,
      { prewarmPages: (pages) => warmed.push([...pages]) },
      { clock },
    );
    expect(stage.getSettings().smoothScrollMaxPageDistance).toBe(5);
    stage.goToPage(10); // |10−0| = 10 > 5 → instant
    expect(frames.length).toBe(0);
    expect(stage.getCurrentPageIndex()).toBe(10);
    expect(warmed.length).toBe(1);
    expect(warmed[0]).toContain(10);
  });

  it('keeps the tween when |Δpage| is within the cap', () => {
    const { frames, clock } = frameClock();
    const { stage } = harness(12, {}, { clock });
    stage.goToPage(3); // 3 ≤ 5 → smooth
    expect(frames.length).toBeGreaterThan(0);
    expect(stage.getCurrentPageIndex()).toBe(3);
  });

  it('Infinity = always smooth, even across the whole document', () => {
    const { frames, clock } = frameClock();
    const warmed: number[][] = [];
    const { stage } = harness(
      12,
      {
        smoothScrollMaxPageDistance: Infinity,
        prewarmPages: (pages) => warmed.push([...pages]),
      },
      { clock },
    );
    stage.goToPage(11);
    expect(frames.length).toBeGreaterThan(0);
    expect(warmed.length).toBe(0);
  });

  it('explicit instant on a long jump still pre-warms', () => {
    const { frames, clock } = frameClock();
    const warmed: number[][] = [];
    const { stage } = harness(
      12,
      { prewarmPages: (pages) => warmed.push([...pages]) },
      { clock },
    );
    stage.goToPage(11, { behavior: 'instant' });
    expect(frames.length).toBe(0);
    expect(warmed.length).toBe(1);
    expect(warmed[0]).toContain(11);
  });
});

describe('initialPage', () => {
  it('config.initialPage lands on that page at first placement', () => {
    const { stage } = harness(10, { initialPage: 3 });
    expect(stage.getCurrentPageIndex()).toBe(3);
  });
});
