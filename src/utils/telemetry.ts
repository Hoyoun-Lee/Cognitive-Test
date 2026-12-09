export interface CursorPoint {
  x: number; // normalized 0..1000
  y: number; // normalized 0..1000
  t: number; // ms since step start
  hoverOptionId: string | null;
}

export interface HoverDwellSummary {
  optionId: string;
  dwellMs: number;
  entries: number;
}

export interface CursorAnalysis {
  totalDurationMs: number;
  hoverSwitches: number;
  dwellByOption: HoverDwellSummary[];
  rejectedTopOption: HoverDwellSummary | null;
  totalPathDistance: number;
  sampledPoints: CursorPoint[];
}

export interface KeystrokeSnapshot {
  value: string;
  timestampMs: number;
}

export interface KeystrokeMetrics {
  finalText: string;
  totalEdits: number;
  backspaceEvents: number;
  deletedCharsCount: number;
  deletedFragments: string[];
  longestPauseMs: number;
  totalDurationMs: number;
  charsPerMinute: number;
}

export interface SketchMetrics {
  strokeCount: number;
  undoCount: number;
  totalDrawMs: number;
  pauseCount: number;
  pointCount: number;
}

export interface RadarAxes {
  intuition: number;
  defense: number;
  consistency: number;
  unpredictability: number;
}

/**
 * Computes dwell times per option, hover switches, and the top rejected option
 * that the participant hesitated over before choosing `selectedOptionId`.
 */
export function analyzeCursorHesitation(
  points: CursorPoint[],
  selectedOptionId: string,
  optionIds: string[],
  finalTimestampMs?: number
): CursorAnalysis {
  const dwellMap = new Map<string, { dwellMs: number; entries: number }>();
  for (const id of optionIds) {
    dwellMap.set(id, { dwellMs: 0, entries: 0 });
  }

  if (points.length === 0) {
    return {
      totalDurationMs: finalTimestampMs ?? 0,
      hoverSwitches: 0,
      dwellByOption: optionIds.map((optionId) => ({ optionId, dwellMs: 0, entries: 0 })),
      rejectedTopOption: null,
      totalPathDistance: 0,
      sampledPoints: [],
    };
  }

  let hoverSwitches = 0;
  let lastNonNullOption: string | null = null;
  let prevHoverOption: string | null = null;
  let totalPathDistance = 0;

  for (let i = 0; i < points.length; i++) {
    const curr = points[i];
    const next = points[i + 1];

    if (curr.hoverOptionId && curr.hoverOptionId !== prevHoverOption) {
      const entry = dwellMap.get(curr.hoverOptionId);
      if (entry) {
        entry.entries += 1;
      }
      if (lastNonNullOption && lastNonNullOption !== curr.hoverOptionId) {
        hoverSwitches += 1;
      }
      lastNonNullOption = curr.hoverOptionId;
    }
    prevHoverOption = curr.hoverOptionId;

    if (next) {
      const dt = Math.max(0, next.t - curr.t);
      if (curr.hoverOptionId) {
        const entry = dwellMap.get(curr.hoverOptionId);
        if (entry) {
          entry.dwellMs += dt;
        }
      }
      const dx = next.x - curr.x;
      const dy = next.y - curr.y;
      totalPathDistance += Math.hypot(dx, dy);
    } else if (finalTimestampMs && finalTimestampMs > curr.t && curr.hoverOptionId) {
      const entry = dwellMap.get(curr.hoverOptionId);
      if (entry) {
        entry.dwellMs += finalTimestampMs - curr.t;
      }
    }
  }

  const dwellByOption: HoverDwellSummary[] = optionIds.map((optionId) => {
    const data = dwellMap.get(optionId) ?? { dwellMs: 0, entries: 0 };
    return {
      optionId,
      dwellMs: Math.round(data.dwellMs),
      entries: data.entries,
    };
  });

  const rejectedCandidates = dwellByOption
    .filter((d) => d.optionId !== selectedOptionId && d.dwellMs > 0)
    .sort((a, b) => b.dwellMs - a.dwellMs);

  const rejectedTopOption = rejectedCandidates.length > 0 ? rejectedCandidates[0] : null;

  const firstT = points[0].t;
  const lastT = Math.max(points[points.length - 1].t, finalTimestampMs ?? 0);
  const totalDurationMs = Math.max(0, Math.round(lastT - firstT));

  // Downsample up to 120 points for lightweight SVG trajectory rendering
  const maxPoints = 120;
  let sampledPoints = points;
  if (points.length > maxPoints) {
    const step = points.length / maxPoints;
    sampledPoints = [];
    for (let i = 0; i < maxPoints - 1; i++) {
      sampledPoints.push(points[Math.floor(i * step)]);
    }
    sampledPoints.push(points[points.length - 1]);
  }

  return {
    totalDurationMs,
    hoverSwitches,
    dwellByOption,
    rejectedTopOption,
    totalPathDistance: Math.round(totalPathDistance),
    sampledPoints,
  };
}

/**
 * Extracts deleted fragments, backspace events, longest hesitation pause,
 * and typing speed from sequential text snapshots.
 */
export function computeKeystrokeMetrics(snapshots: KeystrokeSnapshot[]): KeystrokeMetrics {
  if (snapshots.length === 0) {
    return {
      finalText: '',
      totalEdits: 0,
      backspaceEvents: 0,
      deletedCharsCount: 0,
      deletedFragments: [],
      longestPauseMs: 0,
      totalDurationMs: 0,
      charsPerMinute: 0,
    };
  }

  let backspaceEvents = 0;
  let deletedCharsCount = 0;
  let longestPauseMs = 0;
  const rawDeletedSegments: string[] = [];

  // Track peak contiguous draft before shrinkages so we recover meaningful erased phrases
  let currentErasedBuffer = '';
  let prevValue = snapshots[0].value;
  let prevTs = snapshots[0].timestampMs;

  for (let i = 1; i < snapshots.length; i++) {
    const curr = snapshots[i];
    const dt = Math.max(0, curr.timestampMs - prevTs);
    if (dt > longestPauseMs) {
      longestPauseMs = dt;
    }

    if (curr.value.length < prevValue.length) {
      backspaceEvents += 1;
      const diff = prevValue.length - curr.value.length;
      deletedCharsCount += diff;

      // Identify removed slice via common prefix/suffix
      let prefixLen = 0;
      const minLen = Math.min(prevValue.length, curr.value.length);
      while (prefixLen < minLen && prevValue[prefixLen] === curr.value[prefixLen]) {
        prefixLen++;
      }
      let suffixLen = 0;
      while (
        suffixLen < minLen - prefixLen &&
        prevValue[prevValue.length - 1 - suffixLen] === curr.value[curr.value.length - 1 - suffixLen]
      ) {
        suffixLen++;
      }
      const removed = prevValue.slice(prefixLen, prevValue.length - suffixLen);
      if (removed) {
        currentErasedBuffer = removed + currentErasedBuffer;
      }
    } else {
      if (currentErasedBuffer.trim().length >= 2) {
        rawDeletedSegments.push(currentErasedBuffer.trim());
      }
      currentErasedBuffer = '';
    }

    prevValue = curr.value;
    prevTs = curr.timestampMs;
  }

  if (currentErasedBuffer.trim().length >= 2) {
    rawDeletedSegments.push(currentErasedBuffer.trim());
  }

  // Deduplicate adjacent or duplicate fragments while keeping order
  const deletedFragments = Array.from(new Set(rawDeletedSegments)).slice(0, 6);

  const finalText = snapshots[snapshots.length - 1].value;
  const totalDurationMs = Math.max(
    0,
    Math.round(snapshots[snapshots.length - 1].timestampMs - snapshots[0].timestampMs)
  );

  const minutes = totalDurationMs / 60000;
  const charsPerMinute =
    minutes > 0.01 ? Math.round((finalText.length + deletedCharsCount) / minutes) : finalText.length * 10;

  return {
    finalText,
    totalEdits: Math.max(0, snapshots.length - 1),
    backspaceEvents,
    deletedCharsCount,
    deletedFragments,
    longestPauseMs: Math.round(longestPauseMs),
    totalDurationMs,
    charsPerMinute,
  };
}

/**
 * Clamps cognitive radar scores cleanly into [5, 100].
 */
export function clampRadarAxes(raw: Partial<RadarAxes>): RadarAxes {
  const clamp = (v: unknown, fallback: number) => {
    const num = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.max(5, Math.min(100, Math.round(num)));
  };
  return {
    intuition: clamp(raw.intuition, 62),
    defense: clamp(raw.defense, 58),
    consistency: clamp(raw.consistency, 70),
    unpredictability: clamp(raw.unpredictability, 45),
  };
}

/**
 * Browser-and-Node compatible SHA-256 hex digest using Web Crypto API.
 */
export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
