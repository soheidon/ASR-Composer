import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  ApiKeyPanel,
  LLM_API_KEY_PROVIDERS,
  createAsrGatewayApiKeysClient,
  loadGatewayApiProviderItems,
  type GatewayApiKeysClient,
} from "./index";

describe("features/gateway-api-settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the 8 API key rows without dashboard visibility checkboxes, Gateway profiles, or Ollama section", async () => {
    const client: GatewayApiKeysClient = {
      checkAllApiKeys: vi.fn().mockResolvedValue({
        deepseek: { set: true, env_var: "DEEPSEEK_API_KEY" },
        "kimi-code": { set: false, env_var: "KIMI_CODE_API_KEY" },
      }),
      setEnvApiKey: vi.fn().mockResolvedValue(undefined),
      updateProviderApiKeyEnv: vi.fn().mockResolvedValue(undefined),
      updateProviderModelSettings: vi.fn().mockResolvedValue(undefined),
    };

    render(
      <ApiKeyPanel
        client={client}
        loadProviders={async () => [...LLM_API_KEY_PROVIDERS]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("gateway-api-key-panel")).toBeInTheDocument();
    });

    for (const p of LLM_API_KEY_PROVIDERS) {
      expect(screen.getByTestId(`gateway-api-provider-row-${p.id}`)).toBeInTheDocument();
    }

    expect(screen.queryByText("ダッシュボードに表示")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText("設定済")).toBeInTheDocument();
    expect(screen.getByText("未設定")).toBeInTheDocument();
  });

  it("expands a row, saves API key, and updates default model / thinking mode / reasoning effort", async () => {
    const client: GatewayApiKeysClient = {
      checkAllApiKeys: vi.fn().mockResolvedValue({
        deepseek: { set: true, env_var: "DEEPSEEK_API_KEY" },
        "kimi-code": { set: false, env_var: "KIMI_CODE_API_KEY" },
      }),
      setEnvApiKey: vi.fn().mockResolvedValue(undefined),
      updateProviderApiKeyEnv: vi.fn().mockResolvedValue(undefined),
      updateProviderModelSettings: vi.fn().mockResolvedValue(undefined),
    };

    render(
      <ApiKeyPanel
        client={client}
        loadProviders={async () => [...LLM_API_KEY_PROVIDERS]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("gateway-api-provider-row-deepseek")).toBeInTheDocument();
    });

    // Expand DeepSeek row and verify ModelSelector + Thinking Mode + Reasoning Effort
    const deepseekRow = screen.getByTestId("gateway-api-provider-row-deepseek");
    fireEvent.click(deepseekRow.querySelector("button.accordion-header")!);

    const modelSelect = screen.getByLabelText("既定モデル") as HTMLSelectElement;
    expect(modelSelect.options.length).toBeGreaterThan(1);

    // Switch thinking mode to thinking -> triggers updateProviderModelSettings
    const thinkingSelect = screen.getByLabelText("思考モード") as HTMLSelectElement;
    fireEvent.change(thinkingSelect, { target: { value: "thinking" } });

    await waitFor(() => {
      expect(client.updateProviderModelSettings).toHaveBeenCalledWith(
        "deepseek",
        expect.objectContaining({
          thinkingMode: "thinking",
        }),
      );
    });

    // Expand Kimi Code row and save API key
    const kimiCodeRow = screen.getByTestId("gateway-api-provider-row-kimi-code");
    fireEvent.click(kimiCodeRow.querySelector("button.accordion-header")!);

    expect(
      screen.getByText(/Kimi Code subscription用。通常のKimi APIとは別のAPIキーが必要です。/),
    ).toBeInTheDocument();

    const keyInput = kimiCodeRow.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: "sk-kimi-test-123" } });
    fireEvent.click(within(kimiCodeRow).getByRole("button", { name: "キーを保存" }));

    await waitFor(() => {
      expect(client.setEnvApiKey).toHaveBeenCalledWith("sk-kimi-test-123", "KIMI_CODE_API_KEY");
    });
  });

  it("bridges ASR Tauri commands with provider ID mapping and saves model/thinking/reasoning options", async () => {
    const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "load_api_settings") {
        return {
          providers: {
            moonshot: {
              env_name: "CUSTOM_MOONSHOT_KEY",
              base_url: "https://api.moonshot.ai/v1",
              default_model: "kimi-k2.5",
              options: { thinking_mode: "thinking", reasoning_effort: "high" },
            },
          },
        };
      }
      if (cmd === "get_env_var") {
        return args?.name === "DEEPSEEK_API_KEY" ? "sk-ds" : null;
      }
      if (cmd === "save_provider_secret") {
        return { persisted: true };
      }
      return undefined;
    });

    const items = await loadGatewayApiProviderItems(invokeMock as any);
    const kimiItem = items.find((i) => i.id === "kimi")!;
    expect(kimiItem.apiKeyEnv).toBe("CUSTOM_MOONSHOT_KEY");
    expect(kimiItem.defaultModel).toBe("kimi-k2.5");
    expect(kimiItem.thinkingMode).toBe("thinking");
    expect(kimiItem.reasoningEffort).toBe("high");

    const client = createAsrGatewayApiKeysClient(invokeMock as any);
    const statuses = await client.checkAllApiKeys();
    expect(statuses.deepseek).toEqual({ set: true, env_var: "DEEPSEEK_API_KEY" });
    expect(statuses.kimi).toEqual({ set: false, env_var: "CUSTOM_MOONSHOT_KEY" });

    await client.updateProviderModelSettings("deepseek", {
      model: "deepseek-reasoner",
      thinkingMode: "thinking",
      reasoningEffort: "high",
    });
    expect(invokeMock).toHaveBeenCalledWith("save_provider_config", {
      input: {
        providerId: "deepseek",
        envName: "DEEPSEEK_API_KEY",
        baseUrl: "https://api.deepseek.com",
        defaultModel: "deepseek-reasoner",
        options: {
          thinking_mode: "thinking",
          reasoning_effort: "high",
        },
      },
    });
  });
});
