import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeCursorHesitation,
  computeKeystrokeMetrics,
  clampRadarAxes,
  sha256Hex,
  type CursorPoint,
  type KeystrokeSnapshot,
} from './telemetry';

test('analyzeCursorHesitation identifies rejected hover option and switches', () => {
  const points: CursorPoint[] = [
    { x: 100, y: 100, t: 0, hoverOptionId: 'A' },
    { x: 120, y: 110, t: 1400, hoverOptionId: 'A' },
    { x: 500, y: 200, t: 1600, hoverOptionId: null },
    { x: 800, y: 300, t: 1800, hoverOptionId: 'C' },
    { x: 810, y: 310, t: 2300, hoverOptionId: 'C' },
  ];

  const analysis = analyzeCursorHesitation(points, 'C', ['A', 'B', 'C', 'D'], 2500);

  assert.equal(analysis.hoverSwitches, 1);
  assert.equal(analysis.rejectedTopOption?.optionId, 'A');
  assert.equal(analysis.rejectedTopOption?.dwellMs, 1600);
  assert.equal(analysis.totalDurationMs, 2500);
});

test('computeKeystrokeMetrics extracts deleted phrases and longest pause', () => {
  const snapshots: KeystrokeSnapshot[] = [
    { value: '', timestampMs: 0 },
    { value: '솔직히 뻔한 답은', timestampMs: 800 },
    { value: '솔직히 뻔한 답', timestampMs: 1100 },
    { value: '솔직히 뻔한 ', timestampMs: 1200 },
    { value: '솔직히 ', timestampMs: 1300 },
    { value: '창의적인 발상을 봅니다', timestampMs: 4900 },
  ];

  const metrics = computeKeystrokeMetrics(snapshots);

  assert.equal(metrics.finalText, '창의적인 발상을 봅니다');
  assert.equal(metrics.backspaceEvents, 3);
  assert.equal(metrics.longestPauseMs, 3600);
  assert.ok(metrics.deletedFragments.some((f) => f.includes('뻔한')));
});

test('clampRadarAxes enforces bounds and defaults', () => {
  const clamped = clampRadarAxes({
    intuition: 120,
    defense: -10,
    consistency: NaN,
    unpredictability: 74.6,
  });

  assert.deepEqual(clamped, {
    intuition: 100,
    defense: 5,
    consistency: 70,
    unpredictability: 75,
  });
});

test('sha256Hex produces deterministic 64-char hex digest', async () => {
  const h1 = await sha256Hex('prediction|salt123');
  const h2 = await sha256Hex('prediction|salt123');
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
});
