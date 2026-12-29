import { describe, expect, it, vi } from "vitest";
import {
  computeRecommendedTimeoutSecs,
  renderOllamaBenchmarkResultHtml,
  runOllamaModelBenchmark,
} from "./ollama-benchmark";

describe("ollama-benchmark", () => {
  it("computes and clamps recommended timeout based on model chunkSize", () => {
    // Normal model (chunkSize = 15): 5x eval scaling
    // eval=4s -> 4*5*3 + 2 + 60 = 122 -> rounded to 180
    expect(computeRecommendedTimeoutSecs(4, 2, "qwen3.5:9b")).toBe(180);
    // Very fast -> clamped to min 120
    expect(computeRecommendedTimeoutSecs(0.5, 0.2, "qwen3.5:9b")).toBe(120);
    // Very slow -> clamped to max 7200
    expect(computeRecommendedTimeoutSecs(2000, 10, "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M")).toBe(7200);
    // llm-jp-4.2-8b-thinking (chunkSize = 5): eval=26s, load=5s -> 26*(5/3)*3 + 5 + 60 = 195 -> 240
    expect(computeRecommendedTimeoutSecs(26, 5, "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M")).toBe(240);
  });

  it("omits think for llm-jp-4.2-8b-thinking and extracts thinking & JSON metrics", async () => {
    const mockInvoke = vi.fn().mockResolvedValue({
      message: {
        content: JSON.stringify({
          proposals: [{ segmentId: "bench-1", correctedText: "今日は外来の診察をおこないました", explanation: "OK" }],
        }),
        thinking: "analyzing...",
      },
      done_reason: "stop",
      eval_count: 150,
      eval_duration: 3_000_000_000,
      load_duration: 2_000_000_000,
    });
    let t = 1000;
    const result = await runOllamaModelBenchmark({
      baseUrl: "http://localhost:11434",
      modelTag: "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M",
      invokeTauri: mockInvoke,
      now: () => {
        const cur = t;
        t += 5500;
        return cur;
      },
    });

    const sentInput = mockInvoke.mock.calls[0][1].input;
    expect("think" in sentInput).toBe(false);
    expect(sentInput.options.num_predict).toBe(4096);
    expect(result.status).toBe("ok");
    expect(result.tokensPerSec).toBeCloseTo(50, 1);
    expect(result.hasThinking).toBe(true);
    expect(result.thinkingChars).toBe(12);
    expect(result.jsonValid).toBe(true);
    expect(result.loadSecs).toBe(2);
    expect(result.evalSecs).toBe(3);
    expect(result.wallSecs).toBe(5.5);
  });

  it("sends think: false for regular models and returns error result on failure", async () => {
    const mockInvoke = vi.fn().mockRejectedValue(new Error("timeout <script>x</script>"));
    const result = await runOllamaModelBenchmark({
      baseUrl: "http://localhost:11434",
      modelTag: "qwen3.5:9b",
      invokeTauri: mockInvoke,
    });
    const sentInput = mockInvoke.mock.calls[0][1].input;
    expect(sentInput.think).toBe(false);
    expect(sentInput.options.num_predict).toBe(2048);
    expect(result.status).toBe("error");
    expect(result.errorMessage).toContain("timeout");

    const html = renderOllamaBenchmarkResultHtml(result);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders margin-included recommended timeout label and note for ok result", () => {
    const html = renderOllamaBenchmarkResultHtml({
      status: "ok",
      modelTag: "qwen3.5:9b",
      wallSecs: 12.4,
      loadSecs: 2.0,
      evalSecs: 10.4,
      evalCount: 200,
      tokensPerSec: 19.2,
      hasThinking: false,
      thinkingChars: 0,
      jsonValid: true,
      recommendedTimeoutSecs: 240,
      doneReason: "stop",
      errorMessage: null,
    });
    expect(html).toContain("推奨タイムアウト目安（余裕込み）:");
    expect(html).toContain("240秒");
    expect(html).toContain("ばらつきや本番バッチ分の余裕を含めた自動計算値です（計測完了時にタイムアウト欄へ自動反映）。");
    expect(html).toContain('data-ollama-apply-timeout="240"');
  });
});
