export interface ApiKeyStatus {
  set: boolean;
  env_var: string;
}

export type AllApiKeyStatus = Record<string, ApiKeyStatus>;

export interface ApiKeyProviderItem {
  id: string;
  asrProviderId: string;
  displayName: string;
  apiKeyEnv: string;
  defaultBaseUrl: string;
  preferredModels: string[];
  defaultModel?: string;
  thinkingMode?: string;
  reasoningEffort?: string;
}

export interface UpdateProviderModelSettingsArgs {
  model: string;
  thinkingMode?: string;
  reasoningEffort?: string;
}

export interface GatewayApiKeysClient {
  checkAllApiKeys(): Promise<AllApiKeyStatus>;
  setEnvApiKey(key: string, envVarName: string): Promise<void>;
  updateProviderApiKeyEnv(providerId: string, apiKeyEnv: string): Promise<void>;
  updateProviderModelSettings(
    providerId: string,
    args: UpdateProviderModelSettingsArgs,
  ): Promise<void>;
}
