import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { SubconsciousMirror } from './components/SubconsciousMirror';

export default function App() {
  const [resetSignal, setResetSignal] = useState(0);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            인지 성향 연구실
          </span>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setResetSignal((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>실험 초기화</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8 md:py-10">
        <SubconsciousMirror resetSignal={resetSignal} />
      </main>
    </div>
  );
}
