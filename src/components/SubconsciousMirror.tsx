import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Eraser, Loader2, Play, RotateCcw, Square, Undo2 } from 'lucide-react';
import {
  analyzeCursorHesitation,
  computeKeystrokeMetrics,
  type CursorAnalysis,
  type CursorPoint,
  type KeystrokeMetrics,
  type KeystrokeSnapshot,
  type SketchMetrics,
} from '../utils/telemetry';

interface OptionItem {
  id: string;
  label: string;
  sublabel: string;
}

interface ScenarioConfig {
  id: 'professor' | 'general';
  name: string;
  step1Question: string;
  options: OptionItem[];
  step2Question: string;
  step2Placeholder: string;
  step3Question: string;
}

const SCENARIOS: Record<'professor' | 'general', ScenarioConfig> = {
  professor: {
    id: 'professor',
    name: '교수님 전용',
    step1Question:
      '교수님, "AI가 사람을 당황시키는 일은 아직 못 할 것 같다"고 말씀하신 가장 큰 이유는 무엇인가요?',
    options: [
      {
        id: 'A',
        label: '예측 가능한 확률 통계의 한계',
        sublabel: '결국 학습 데이터 안의 모범 답안만 맴돌 것 같아서',
      },
      {
        id: 'B',
        label: '인간 고유의 맥락과 눈치의 부재',
        sublabel: '지금 상대가 무슨 생각을 하는지 현장에서 못 읽어서',
      },
      {
        id: 'C',
        label: '의도 없는 모방에 대한 회의감',
        sublabel: '놀라움은 진심이 아니라 연출에서 온다고 믿기 때문에',
      },
      {
        id: 'D',
        label: '학생들이 정말 해낼지 궁금한 도발',
        sublabel: '사실은 누군가 내 예상을 깨주길 은근히 기대해서',
      },
    ],
    step2Question:
      '방금 그 선택지를 고르신 이유나, 이번 기말과제에서 솔직히 가장 기대가 안 되었던 뻔한 접근법 하나만 적어주세요.',
    step2Placeholder: '떠오르는 생각을 그대로 한 문장으로 적어보세요...',
    step3Question:
      '마지막입니다. 지금 이 순간 머릿속에 떠오르는 기분이나 형태를 5초 안에 자유롭게 선으로 그려주세요.',
  },
  general: {
    id: 'general',
    name: '일반인용',
    step1Question:
      '사람이 AI 앞에서 가장 불쾌하거나 당황스럽게 느끼는 순간은 언제라고 생각하시나요?',
    options: [
      {
        id: 'A',
        label: '내가 숨긴 감정을 먼저 알아챌 때',
        sublabel: '말하지 않은 속마음이나 망설임을 들킨 기분',
      },
      {
        id: 'B',
        label: '사람보다 더 차분하게 반박할 때',
        sublabel: '감정적 동요 없이 내 논리의 허점을 찌를 때',
      },
      {
        id: 'C',
        label: '내 다음 행동을 미리 맞힐 때',
        sublabel: '내가 자유 의지로 골랐다고 믿은 선택이 예측될 때',
      },
      {
        id: 'D',
        label: '인간처럼 사소한 실수를 흉내 낼 때',
        sublabel: '기계와 사람의 경계가 모호해지는 불쾌한 골짜기',
      },
    ],
    step2Question:
      '방금 선택한 답에 대해, 남들에게 보이기엔 무난하지만 실제로는 조금 다르게 생각하는 부분이 있다면 한 줄로 적어주세요.',
    step2Placeholder: '짧고 솔직한 한 문장을 입력해보세요...',
    step3Question:
      '마지막입니다. 지금 느끼는 집중도나 긴장감을 5초 안에 단순한 선으로 그려주세요.',
  },
};

interface ForensicReport {
  headline: string;
  surfaceVsSubtext: string;
  sketchReading: string;
  evidenceBullets: string[];
  predictedReaction: string;
  disarmRating: number;
}

interface SubconsciousMirrorProps {
  resetSignal: number;
}

export function SubconsciousMirror({ resetSignal }: SubconsciousMirrorProps) {
  const [scenarioKey, setScenarioKey] = useState<'professor' | 'general'>('professor');
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Step 1 state
  const [selectedOption, setSelectedOption] = useState<OptionItem | null>(null);
  const step1StartRef = useRef<number>(performance.now());
  const cursorPointsRef = useRef<CursorPoint[]>([]);
  const activeHoverRef = useRef<string | null>(null);
  const step1BoxRef = useRef<HTMLDivElement | null>(null);
  const [cursorAnalysis, setCursorAnalysis] = useState<CursorAnalysis | null>(null);

  // Step 2 state
  const [sentence, setSentence] = useState('');
  const [sentenceError, setSentenceError] = useState<string | null>(null);
  const keystrokeSnapshotsRef = useRef<KeystrokeSnapshot[]>([]);
  const step2StartRef = useRef<number>(performance.now());
  const [keystrokeMetrics, setKeystrokeMetrics] = useState<KeystrokeMetrics | null>(null);

  // Step 3 state (Canvas sketch)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const strokesRef = useRef<Array<Array<{ x: number; y: number }>>>([]);
  const currentStrokeRef = useRef<Array<{ x: number; y: number }>>([]);
  const drawStartRef = useRef<number | null>(null);
  const lastStrokeEndRef = useRef<number | null>(null);
  const undoCountRef = useRef(0);
  const pauseCountRef = useRef(0);
  const [hasInk, setHasInk] = useState(false);
  const [sketchError, setSketchError] = useState<string | null>(null);
  const [sketchDataUrl, setSketchDataUrl] = useState<string | null>(null);
  const [sketchMetrics, setSketchMetrics] = useState<SketchMetrics | null>(null);

  // Step 4 state (AI Analysis)
  const [analyzing, setAnalyzing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [report, setReport] = useState<ForensicReport | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayText, setReplayText] = useState<string | null>(null);
  const replayTimersRef = useRef<number[]>([]);

  const scenario = SCENARIOS[scenarioKey];

  const resetAll = useCallback(() => {
    setStep(1);
    setSelectedOption(null);
    step1StartRef.current = performance.now();
    cursorPointsRef.current = [];
    activeHoverRef.current = null;
    setCursorAnalysis(null);

    setSentence('');
    setSentenceError(null);
    keystrokeSnapshotsRef.current = [];
    setKeystrokeMetrics(null);

    strokesRef.current = [];
    currentStrokeRef.current = [];
    drawStartRef.current = null;
    lastStrokeEndRef.current = null;
    undoCountRef.current = 0;
    pauseCountRef.current = 0;
    setHasInk(false);
    setSketchError(null);
    setSketchDataUrl(null);
    setSketchMetrics(null);

    setAnalyzing(false);
    setApiError(null);
    setReport(null);
    for (const id of replayTimersRef.current) {
      window.clearTimeout(id);
    }
    replayTimersRef.current = [];
    setReplayPlaying(false);
    setReplayText(null);
  }, []);

  const toggleKeystrokeReplay = () => {
    if (replayPlaying) {
      for (const id of replayTimersRef.current) {
        window.clearTimeout(id);
      }
      replayTimersRef.current = [];
      setReplayPlaying(false);
      return;
    }

    const snaps = keystrokeSnapshotsRef.current;
    if (snaps.length === 0) return;

    for (const id of replayTimersRef.current) {
      window.clearTimeout(id);
    }
    replayTimersRef.current = [];
    setReplayPlaying(true);

    const baseTs = snaps[0].timestampMs;
    const maxTotalMs = 4500;
    const rawSpan = Math.max(1, snaps[snaps.length - 1].timestampMs - baseTs);
    const scale = rawSpan > maxTotalMs ? maxTotalMs / rawSpan : 1;

    snaps.forEach((snap, idx) => {
      const delay = Math.round((snap.timestampMs - baseTs) * scale);
      const timerId = window.setTimeout(() => {
        setReplayText(snap.value);
        if (idx === snaps.length - 1) {
          setReplayPlaying(false);
        }
      }, delay);
      replayTimersRef.current.push(timerId);
    });
  };

  useEffect(() => {
    resetAll();
  }, [resetSignal, resetAll]);

  useEffect(() => {
    return () => {
      for (const id of replayTimersRef.current) {
        window.clearTimeout(id);
      }
    };
  }, []);

  // Canvas redraw helper
  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle calibration grid lines
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    for (let x = 80; x < canvas.width; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 70; y < canvas.height; y += 70) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const allStrokes = [...strokesRef.current];
    if (currentStrokeRef.current.length > 0) {
      allStrokes.push(currentStrokeRef.current);
    }

    for (const stroke of allStrokes) {
      if (stroke.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      if (stroke.length === 1) {
        ctx.lineTo(stroke[0].x + 0.5, stroke[0].y + 0.5);
      } else {
        for (let i = 1; i < stroke.length; i++) {
          ctx.lineTo(stroke[i].x, stroke[i].y);
        }
      }
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    if (step === 3) {
      redrawCanvas();
    }
  }, [step, redrawCanvas]);

  // Step 1 cursor tracking
  const recordCursorPoint = (clientX: number, clientY: number, hoverOptionId: string | null) => {
    const box = step1BoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const x = Math.max(0, Math.min(1000, Math.round(((clientX - rect.left) / rect.width) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round(((clientY - rect.top) / rect.height) * 1000)));
    const t = Math.round(performance.now() - step1StartRef.current);

    const last = cursorPointsRef.current[cursorPointsRef.current.length - 1];
    if (last && t - last.t < 16 && hoverOptionId === last.hoverOptionId) {
      return;
    }
    cursorPointsRef.current.push({ x, y, t, hoverOptionId });
  };

  const handleSelectOption = (opt: OptionItem, clientX?: number, clientY?: number) => {
    const endT = Math.round(performance.now() - step1StartRef.current);
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      recordCursorPoint(clientX, clientY, opt.id);
    }
    const analysis = analyzeCursorHesitation(
      cursorPointsRef.current,
      opt.id,
      scenario.options.map((o) => o.id),
      endT
    );
    setSelectedOption(opt);
    setCursorAnalysis(analysis);

    // Prepare Step 2 keystroke capture
    step2StartRef.current = performance.now();
    keystrokeSnapshotsRef.current = [{ value: '', timestampMs: 0 }];
    setStep(2);
  };

  // Step 2 keystroke logging
  const handleSentenceChange = (newValue: string) => {
    setSentence(newValue);
    if (sentenceError) setSentenceError(null);
    keystrokeSnapshotsRef.current.push({
      value: newValue,
      timestampMs: Math.round(performance.now() - step2StartRef.current),
    });
  };

  const handleStep2Submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (sentence.trim().length < 2) {
      setSentenceError('최소 2글자 이상의 짧은 생각을 입력해주세요.');
      return;
    }
    const metrics = computeKeystrokeMetrics(keystrokeSnapshotsRef.current);
    setKeystrokeMetrics(metrics);
    setStep(3);
  };

  // Step 3 pointer drawing handlers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const now = performance.now();
    if (drawStartRef.current === null) {
      drawStartRef.current = now;
    }
    if (lastStrokeEndRef.current !== null && now - lastStrokeEndRef.current > 900) {
      pauseCountRef.current += 1;
    }
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    currentStrokeRef.current = [pt];
    setSketchError(null);
    setHasInk(true);
    redrawCanvas();
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const pt = getCanvasPoint(e);
    currentStrokeRef.current.push(pt);
    redrawCanvas();
  };

  const handleCanvasPointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    if (currentStrokeRef.current.length > 0) {
      strokesRef.current.push(currentStrokeRef.current);
      currentStrokeRef.current = [];
      lastStrokeEndRef.current = performance.now();
      redrawCanvas();
    }
  };

  const handleUndoStroke = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    undoCountRef.current += 1;
    setHasInk(strokesRef.current.length > 0);
    redrawCanvas();
  };

  const handleClearCanvas = () => {
    if (strokesRef.current.length > 0) {
      undoCountRef.current += strokesRef.current.length;
    }
    strokesRef.current = [];
    currentStrokeRef.current = [];
    setHasInk(false);
    redrawCanvas();
  };

  const submitForensics = async () => {
    if (!hasInk || strokesRef.current.length === 0) {
      setSketchError('캔버스에 간단한 선이나 도형을 하나 이상 그려주세요.');
      return;
    }
    const canvas = canvasRef.current;
    const dataUrl = canvas ? canvas.toDataURL('image/png') : null;
    const pointCount = strokesRef.current.reduce((acc, s) => acc + s.length, 0);
    const totalDrawMs = drawStartRef.current ? Math.round(performance.now() - drawStartRef.current) : 0;

    const sMetrics: SketchMetrics = {
      strokeCount: strokesRef.current.length,
      undoCount: undoCountRef.current,
      totalDrawMs,
      pauseCount: pauseCountRef.current,
      pointCount,
    };

    setSketchDataUrl(dataUrl);
    setSketchMetrics(sMetrics);
    setStep(4);
    setAnalyzing(true);
    setApiError(null);

    try {
      const res = await fetch('/api/forensics/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaMode: scenarioKey,
          questionText: scenario.step1Question,
          selectedOption: selectedOption ? `${selectedOption.id}. ${selectedOption.label}` : '',
          options: scenario.options.map((o) => `${o.id}. ${o.label}`),
          cursorAnalysis,
          keystrokeMetrics,
          sketchMetrics: sMetrics,
          sketchDataUrl: dataUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '행동 포렌식 분석에 실패했습니다.');
      }
      setReport(data);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : '분석 요청 중 오류가 발생했습니다.');
    } finally {
      setAnalyzing(false);
    }
  };

  const retryAnalysis = async () => {
    setAnalyzing(true);
    setApiError(null);
    try {
      const res = await fetch('/api/forensics/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaMode: scenarioKey,
          questionText: scenario.step1Question,
          selectedOption: selectedOption ? `${selectedOption.id}. ${selectedOption.label}` : '',
          options: scenario.options.map((o) => `${o.id}. ${o.label}`),
          cursorAnalysis,
          keystrokeMetrics,
          sketchMetrics,
          sketchDataUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '행동 포렌식 분석에 실패했습니다.');
      }
      setReport(data);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : '분석 요청 중 오류가 발생했습니다.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <section className="space-y-8" aria-labelledby="module1-heading">
      {/* Header & Scenario Switcher */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {step < 4 ? '3단계 인지 성향 보정 테스트' : '행동 포렌식 분석 결과'}
          </p>
          <h1 id="module1-heading" className="mt-1.5 text-3xl font-bold tracking-tight text-slate-900">
            {step < 4
              ? 'AI 반응 스타일 및 직관 성향 진단'
              : '무의식 포렌식: 당신이 지우고 망설인 0.8초'}
          </h1>
        </div>

        <div className="flex items-center gap-1 self-start rounded-lg bg-slate-200/70 p-1">
          {(['professor', 'general'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setScenarioKey(key);
                resetAll();
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                scenarioKey === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {SCENARIOS[key].name}
            </button>
          ))}
        </div>
      </div>

      {/* STEP 1 */}
      {step === 1 && (
        <div
          ref={step1BoxRef}
          onMouseMove={(e) => recordCursorPoint(e.clientX, e.clientY, activeHoverRef.current)}
          className="rounded-xl border border-slate-200 bg-white p-6 md:p-8"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-mono text-blue-700">보정 단계 01 / 03</p>
            <h2 className="mt-2 text-xl font-semibold text-slate-900">{scenario.step1Question}</h2>
            <p className="mt-2 text-sm text-slate-500">
              가장 먼저 마음이 가는 항목 하나를 편하게 선택해 주세요. 정답은 없습니다.
            </p>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {scenario.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onMouseEnter={(e) => {
                  activeHoverRef.current = opt.id;
                  recordCursorPoint(e.clientX, e.clientY, opt.id);
                }}
                onMouseLeave={(e) => {
                  if (activeHoverRef.current === opt.id) {
                    activeHoverRef.current = null;
                  }
                  recordCursorPoint(e.clientX, e.clientY, null);
                }}
                onClick={(e) => handleSelectOption(opt, e.clientX, e.clientY)}
                className="group flex flex-col items-start justify-between rounded-xl border border-slate-200 bg-slate-50/40 p-5 text-left transition-colors hover:border-blue-600 hover:bg-blue-50/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <div className="flex w-full items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-slate-500 group-hover:text-blue-700">
                    선택지 {opt.id}
                  </span>
                  <ArrowRight
                    className="h-4 w-4 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-3 text-base font-semibold text-slate-900">{opt.label}</p>
                <p className="mt-1 text-sm text-slate-600">{opt.sublabel}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* STEP 2 */}
      {step === 2 && (
        <form
          onSubmit={handleStep2Submit}
          className="rounded-xl border border-slate-200 bg-white p-6 md:p-8"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-mono text-blue-700">보정 단계 02 / 03</p>
            <h2 className="mt-2 text-xl font-semibold text-slate-900">{scenario.step2Question}</h2>
            <p className="mt-2 text-sm text-slate-500">
              방금 고르신 항목 ({selectedOption?.id}. {selectedOption?.label})을 염두에 두고 자유롭게
              입력해 주세요.
            </p>
          </div>

          <div className="mt-6">
            <label htmlFor="honest-sentence" className="block text-sm font-medium text-slate-700">
              피험자 진술 입력
            </label>
            <textarea
              id="honest-sentence"
              rows={3}
              value={sentence}
              onChange={(e) => handleSentenceChange(e.target.value)}
              placeholder={scenario.step2Placeholder}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
            {sentenceError && (
              <p className="mt-2 text-xs text-rose-700" role="alert">
                {sentenceError}
              </p>
            )}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-5">
            <span className="text-xs text-slate-500">입력 완료 후 마지막 보정 단계로 넘어갑니다.</span>
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
            >
              <span>다음 단계로</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>
      )}

      {/* STEP 3 */}
      {step === 3 && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-mono text-blue-700">보정 단계 03 / 03</p>
              <h2 className="mt-2 text-xl font-semibold text-slate-900">{scenario.step3Question}</h2>
              <p className="mt-1 text-sm text-slate-500">
                잘 그릴 필요 없습니다. 마우스나 터치로 선이나 도형을 한두 획만 그려보세요.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleUndoStroke}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>되돌리기</span>
              </button>
              <button
                type="button"
                onClick={handleClearCanvas}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                <span>지우기</span>
              </button>
            </div>
          </div>

          <div className="mt-5 overflow-hidden rounded-lg border border-slate-300 bg-white">
            <canvas
              ref={canvasRef}
              data-testid="sketch-canvas"
              width={640}
              height={280}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerLeave={handleCanvasPointerUp}
              className="h-[260px] w-full cursor-crosshair touch-none block"
            />
          </div>

          {sketchError && (
            <p className="mt-2 text-xs text-rose-700" role="alert">
              {sketchError}
            </p>
          )}

          <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-5">
            <span className="text-xs font-mono text-slate-500">
              {hasInk ? '드로잉 입력됨 · 제출 준비 완료' : '캔버스 위를 드래그해 선을 그려주세요'}
            </span>
            <button
              type="button"
              onClick={submitForensics}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
            >
              <span>진단 결과 확인하기</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: FORENSIC REVEAL */}
      {step === 4 && (
        <div className="space-y-6" data-testid="forensics-result">
          {analyzing && (
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-8">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  무의식 행동 로그와 스케치 이미지를 대조 분석하고 있습니다...
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  커서 머무름 궤적, 백스페이스 삭제 초안, 필획 멈춤 횟수를 Gemini 멀티모달로 통합 중
                </p>
              </div>
            </div>
          )}

          {apiError && !analyzing && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-6" role="alert">
              <p className="text-sm font-semibold text-rose-900">AI 판독 호출 오류</p>
              <p className="mt-1 text-sm text-rose-800">{apiError}</p>
              <div className="mt-4 flex gap-3">
                <button
                  type="button"
                  onClick={retryAnalysis}
                  className="rounded-lg bg-rose-900 px-4 py-2 text-xs font-medium text-white hover:bg-rose-800"
                >
                  다시 분석 시도
                </button>
                <button
                  type="button"
                  onClick={resetAll}
                  className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-medium text-rose-900 hover:bg-rose-100"
                >
                  처음부터 다시하기
                </button>
              </div>
            </div>
          )}

          {report && !analyzing && (
            <>
              {/* Hero Callout & TTS */}
              <div className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
                <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
                  <div className="max-w-2xl">
                    <p className="text-xs font-mono text-amber-700">
                      ▲ 무의식 행동 모순 포착됨
                    </p>
                    <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                      {report.headline}
                    </h2>
                    <p className="mt-3 text-base leading-relaxed text-slate-700">
                      {report.surfaceVsSubtext}
                    </p>
                  </div>

                  <div className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-5 py-4">
                    <p className="text-xs font-medium text-slate-500">예상 허를 찔림 지수</p>
                    <p className="mt-1 font-mono text-3xl font-bold text-slate-900">
                      {report.disarmRating}
                      <span className="ml-1 text-sm font-normal text-slate-500">/ 100</span>
                    </p>
                  </div>
                </div>

                {report.predictedReaction && (
                  <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3">
                    <p className="text-xs font-medium text-amber-800">AI가 예측한 지금 이 순간의 속마음 독백</p>
                    <p className="mt-1 text-sm font-medium text-slate-900">"{report.predictedReaction}"</p>
                  </div>
                )}

                <div className="mt-6 border-t border-slate-100 pt-5 space-y-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      onClick={toggleKeystrokeReplay}
                      className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap self-start"
                    >
                      {replayPlaying ? (
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{replayPlaying ? '리플레이 정지' : '지워진 입력 과정 무음 리플레이'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={resetAll}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap self-start sm:self-auto"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>실험 다시 진행하기</span>
                    </button>
                  </div>

                  {replayText !== null && (
                    <div
                      aria-live="polite"
                      className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-sm text-slate-800"
                    >
                      <span className="text-xs text-slate-500 mr-2">실시간 타이핑 재현:</span>
                      <span>{replayText || '(빈 입력창)'}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* 3 Evidence Columns: Cursor Trajectory, Deleted Keystrokes, Sketch Vision */}
              <div className="grid gap-6 lg:grid-cols-3">
                {/* 1. Cursor Trajectory Replay */}
                <div className="rounded-xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">01. 커서 망설임 궤적 리플레이</h3>
                    <span className="font-mono text-xs text-slate-500">
                      {cursorAnalysis?.totalDurationMs ?? 0} ms
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    선택 전환 {cursorAnalysis?.hoverSwitches ?? 0}회 · 최종 선택 {selectedOption?.id}
                  </p>

                  <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-2">
                    <svg
                      viewBox="0 0 1000 600"
                      className="h-44 w-full"
                      role="img"
                      aria-label="피험자 마우스 이동 궤적 시각화"
                    >
                      {/* 4 option zones schematic */}
                      {[
                        { id: 'A', x: 40, y: 180, w: 440, h: 170 },
                        { id: 'B', x: 520, y: 180, w: 440, h: 170 },
                        { id: 'C', x: 40, y: 380, w: 440, h: 170 },
                        { id: 'D', x: 520, y: 380, w: 440, h: 170 },
                      ].map((zone) => {
                        const isSelected = selectedOption?.id === zone.id;
                        const isRejectedTop = cursorAnalysis?.rejectedTopOption?.optionId === zone.id;
                        return (
                          <g key={zone.id}>
                            <rect
                              x={zone.x}
                              y={zone.y}
                              width={zone.w}
                              height={zone.h}
                              rx={14}
                              fill={
                                isSelected
                                  ? '#EFF6FF'
                                  : isRejectedTop
                                    ? '#FFFBEB'
                                    : '#FFFFFF'
                              }
                              stroke={
                                isSelected
                                  ? '#2563EB'
                                  : isRejectedTop
                                    ? '#D97706'
                                    : '#CBD5E1'
                              }
                              strokeWidth={isSelected || isRejectedTop ? 4 : 2}
                            />
                            <text
                              x={zone.x + 24}
                              y={zone.y + 48}
                              fontSize="32"
                              fontFamily="JetBrains Mono, monospace"
                              fill={isSelected ? '#1D4ED8' : isRejectedTop ? '#B45309' : '#64748B'}
                            >
                              {zone.id} {isSelected ? '(선택)' : isRejectedTop ? '(망설임)' : ''}
                            </text>
                          </g>
                        );
                      })}

                      {cursorAnalysis && cursorAnalysis.sampledPoints.length > 1 && (
                        <>
                          <polyline
                            fill="none"
                            stroke="#DC2626"
                            strokeWidth="6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={cursorAnalysis.sampledPoints
                              .map((p) => `${p.x},${Math.round(p.y * 0.58)}`)
                              .join(' ')}
                          />
                          <circle
                            cx={cursorAnalysis.sampledPoints[0].x}
                            cy={Math.round(cursorAnalysis.sampledPoints[0].y * 0.58)}
                            r="11"
                            fill="#475569"
                          />
                          <circle
                            cx={cursorAnalysis.sampledPoints[cursorAnalysis.sampledPoints.length - 1].x}
                            cy={Math.round(
                              cursorAnalysis.sampledPoints[cursorAnalysis.sampledPoints.length - 1].y * 0.58
                            )}
                            r="12"
                            fill="#2563EB"
                          />
                        </>
                      )}
                    </svg>
                  </div>

                  <div className="mt-4 space-y-1.5 text-xs">
                    {(cursorAnalysis?.dwellByOption ?? []).map((d) => (
                      <div key={d.optionId} className="flex items-center justify-between font-mono">
                        <span className="text-slate-600">
                          선택지 {d.optionId} 체류
                        </span>
                        <span
                          className={
                            d.optionId === cursorAnalysis?.rejectedTopOption?.optionId
                              ? 'font-semibold text-amber-700'
                              : 'text-slate-900'
                          }
                        >
                          {d.dwellMs} ms
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2. Keystroke & Deleted Draft Forensics */}
                <div className="rounded-xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">02. 백스페이스 삭제 초안 복원</h3>
                    <span className="font-mono text-xs text-slate-500">
                      삭제 {keystrokeMetrics?.backspaceEvents ?? 0}회
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    최장 멈춤 {(keystrokeMetrics?.longestPauseMs ?? 0) / 1000}초 · 입력 속도{' '}
                    {keystrokeMetrics?.charsPerMinute ?? 0} 타/분
                  </p>

                  <div className="mt-4 space-y-4">
                    <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5">
                      <p className="text-xs font-medium text-amber-800">지웠다가 숨긴 조각 (Erased)</p>
                      {keystrokeMetrics && keystrokeMetrics.deletedFragments.length > 0 ? (
                        <ul className="mt-1.5 space-y-1">
                          {keystrokeMetrics.deletedFragments.map((frag, idx) => (
                            <li key={idx} className="font-mono text-xs text-amber-900 line-through">
                              "{frag}"
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-amber-900">
                          지운 글자 없이 단번에 작성함 (통제된 직진 입력 패턴)
                        </p>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                      <p className="text-xs font-medium text-slate-500">최종 제출된 문장 (Surface)</p>
                      <p className="mt-1.5 text-sm text-slate-900">"{keystrokeMetrics?.finalText}"</p>
                    </div>
                  </div>
                </div>

                {/* 3. Multimodal Sketch Reading */}
                <div className="rounded-xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">03. 스케치 필획 멀티모달 판독</h3>
                    <span className="font-mono text-xs text-slate-500">
                      {sketchMetrics?.strokeCount ?? 0}획 · 수정 {sketchMetrics?.undoCount ?? 0}회
                    </span>
                  </div>

                  {sketchDataUrl && (
                    <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 bg-white">
                      <img
                        src={sketchDataUrl}
                        alt="피험자가 그린 5초 직관 스케치"
                        referrerPolicy="no-referrer"
                        className="h-36 w-full object-contain"
                      />
                    </div>
                  )}

                  <p className="mt-4 text-sm leading-relaxed text-slate-700">{report.sketchReading}</p>
                </div>
              </div>

              {/* Concrete Telemetry Evidence List */}
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h3 className="text-sm font-semibold text-slate-900">AI가 포착한 결정적 포렌식 단서 3가지</h3>
                <ul className="mt-3 divide-y divide-slate-100 text-sm text-slate-700">
                  {report.evidenceBullets.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-3 py-2.5">
                      <span className="font-mono text-xs font-semibold text-blue-700 mt-0.5">
                        0{idx + 1}
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
