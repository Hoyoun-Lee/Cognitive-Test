import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function createAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY 환경 변수가 설정되지 않았습니다. Settings > Secrets 패널을 확인해주세요.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

let cachedAi: GoogleGenAI | null = null;

function getAi() {
  if (!cachedAi) {
    cachedAi = createAiClient();
  }
  return cachedAi;
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("high demand");
}

async function withTransientRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !isTransientError(err)) {
        throw err;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function formatApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("GEMINI_API_KEY")) {
    return { status: 500, message: msg };
  }
  if (msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID")) {
    return {
      status: 403,
      message: "Gemini API 키가 유효하지 않거나 권한이 없습니다. Settings > Secrets 패널에서 API 키를 확인해주세요.",
    };
  }
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
    return {
      status: 429,
      message: "API 요청 한도에 도달했습니다. 잠시 후 다시 시도해주세요.",
    };
  }
  if (isTransientError(err)) {
    return {
      status: 503,
      message: "현재 AI 모델 서버 요청량이 일시적으로 많습니다. 몇 초 후 다시 시도해주세요.",
    };
  }
  return {
    status: 500,
    message: msg || "AI 분석 중 예기치 않은 오류가 발생했습니다.",
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "12mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  // =========================================================================
  // Final Assignment (1): Subconscious Telemetry Mirror (Multimodal Forensics)
  // =========================================================================
  app.post("/api/forensics/analyze", async (req: Request, res: Response) => {
    try {
      const {
        personaMode,
        questionText,
        selectedOption,
        options,
        cursorAnalysis,
        keystrokeMetrics,
        sketchMetrics,
        sketchDataUrl,
      } = req.body ?? {};

      if (!selectedOption || !keystrokeMetrics) {
        res.status(400).json({ error: "행동 텔레메트리 데이터가 누락되었습니다." });
        return;
      }

      const ai = getAi();

      const telemetrySummary = {
        personaMode: personaMode || "professor",
        questionText,
        options,
        selectedOption,
        cursorHesitation: {
          totalDurationMs: cursorAnalysis?.totalDurationMs ?? 0,
          hoverSwitches: cursorAnalysis?.hoverSwitches ?? 0,
          rejectedTopOption: cursorAnalysis?.rejectedTopOption ?? null,
          dwellByOption: cursorAnalysis?.dwellByOption ?? [],
        },
        keystrokeForensics: {
          finalText: keystrokeMetrics.finalText,
          deletedFragments: keystrokeMetrics.deletedFragments ?? [],
          backspaceEvents: keystrokeMetrics.backspaceEvents ?? 0,
          deletedCharsCount: keystrokeMetrics.deletedCharsCount ?? 0,
          longestPauseMs: keystrokeMetrics.longestPauseMs ?? 0,
          charsPerMinute: keystrokeMetrics.charsPerMinute ?? 0,
        },
        sketchBehavior: sketchMetrics ?? {},
      };

      const systemPrompt = `당신은 경인교육대학교 AI 창의 컴퓨팅 수업의 "기말과제 (1): AI를 써서 사람을 당황시켜라" 프로젝트에서 작동하는 행동 포렌식 AI입니다.
주의: 귀신 사진이나 공포 연출이 아니라, 상대방(특히 김도용 교수님 또는 피험자)이 미처 의식하지 못했던 '실제 행동 데이터(커서 망설임 시간, 지웠다가 다시 쓴 백스페이스 단어, 입력 중 멈춘 시간, 스케치 획의 주저함)'를 소름 돋을 만큼 정확하게 짚어내어 "어? AI가 이런 것까지 보고 있었다고?" 하며 지적이고 유쾌하게 당황하게 만드는 것이 목표입니다.

규칙:
1. 반드시 제공된 실제 숫자(밀리초/초, 백스페이스 횟수, 지워진 조각, 머문 선택지)를 정확히 인용하세요. 절대 데이터를 지어내지 마세요.
2. 지워진 문장(deletedFragments)이 있다면 반드시 그것과 최종 제출 문장(finalText) 사이의 심리적 간극(체면, 방어, 솔직한 첫 생각의 은폐)을 예리하게 짚으세요.
3. 지워진 문장이 없다면, 망설임 없이 단번에 써 내려간 속도나 커서 이동 패턴, 또는 스케치 이미지를 분석해 통제력/방어기제를 짚으세요.
4. 스케치 이미지가 첨부되어 있으면 그림의 형태, 선의 방향, 여백 활용, 획의 끊김(pauseCount, undoCount)을 구체적으로 해석하세요.
5. 말투는 정중하지만 꿰뚫어 보는 듯한 한국어 존댓말("~셨군요", "~하신 것까지 다 보였습니다")을 사용하세요.`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (typeof sketchDataUrl === "string" && sketchDataUrl.startsWith("data:image/")) {
        const match = sketchDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (match) {
          parts.push({
            inlineData: {
              mimeType: match[1],
              data: match[2],
            },
          });
        }
      }

      parts.push({
        text: `다음 피험자의 실제 행동 포렌식 데이터를 분석하여 피험자가 순간 당황할 만큼 예리한 판독 리포트를 작성하세요.\n\n${JSON.stringify(
          telemetrySummary,
          null,
          2
        )}`,
      });

      const response = await withTransientRetry(() => ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: {
          systemInstruction: systemPrompt,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: {
                type: Type.STRING,
                description: "피험자의 허를 찌르는 한 줄 직격 헤드라인 (예: 'A를 1.4초간 바라보시다 결국 C를 누르셨군요.')",
              },
              surfaceVsSubtext: {
                type: Type.STRING,
                description: "겉으로 제출한 답과 지워진 초안/커서 망설임 사이의 심리적 간극 해설 (3-4문장)",
              },
              sketchReading: {
                type: Type.STRING,
                description: "첨부된 스케치 그림과 드로잉 행동(획 수, 멈춤, 되돌리기)에 대한 구체적 시각·심리 해석 (2-3문장)",
              },
              evidenceBullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "실제 수치를 인용한 3개의 결정적 포렌식 증거 문장",
              },
              predictedReaction: {
                type: Type.STRING,
                description: "이 판독을 읽은 직후 피험자가 속으로 할 법한 당황한 독백 1문장 (예: '어? 내가 저거 지운 걸 어떻게 알았지?')",
              },
              disarmRating: {
                type: Type.INTEGER,
                description: "피험자의 심리적 방어가 흔들린 정도 추정치 (0~100)",
              },
            },
            required: [
              "headline",
              "surfaceVsSubtext",
              "sketchReading",
              "evidenceBullets",
              "predictedReaction",
              "disarmRating",
            ],
          },
        },
      }));

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*splat}", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
