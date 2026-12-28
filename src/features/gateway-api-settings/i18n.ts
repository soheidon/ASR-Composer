export const REQUIRED_GATEWAY_API_KEYS_I18N = [
  "apiKeyPanel.customModel",
  "apiKeyPanel.customPlaceholder",
  "apiKeyPanel.defaultModelLabel",
  "apiKeyPanel.envVarErrorFormat",
  "apiKeyPanel.envVarLabel",
  "apiKeyPanel.errorStatus",
  "apiKeyPanel.glmKeyPlaceholder",
  "apiKeyPanel.glmModelUnavailableOnContract",
  "apiKeyPanel.header",
  "apiKeyPanel.normalMode",
  "apiKeyPanel.notSet",
  "apiKeyPanel.reasoningEffort",
  "apiKeyPanel.reasoningEffortHigh",
  "apiKeyPanel.reasoningEffortLow",
  "apiKeyPanel.reasoningEffortMaxFixed",
  "apiKeyPanel.reasoningEffortMedium",
  "apiKeyPanel.reasoningEffortUnset",
  "apiKeyPanel.saveKey",
  "apiKeyPanel.savedStatus",
  "apiKeyPanel.savingStatus",
  "apiKeyPanel.set",
  "apiKeyPanel.thinkingMode",
  "apiKeyPanel.thinkingModeOn",
  "apiKeyPanel.thinkingOnly",
  "openRouterModels.reasoningExtraHigh",
] as const;

export type GatewayApiKeysI18nKey = (typeof REQUIRED_GATEWAY_API_KEYS_I18N)[number];

const JA_DICT: Record<GatewayApiKeysI18nKey, string> = {
  "apiKeyPanel.customModel": "カスタムモデル...",
  "apiKeyPanel.customPlaceholder": "モデルIDを入力",
  "apiKeyPanel.defaultModelLabel": "既定モデル",
  "apiKeyPanel.envVarErrorFormat": "無効な形式です",
  "apiKeyPanel.envVarLabel": "環境変数名",
  "apiKeyPanel.errorStatus": "保存失敗",
  "apiKeyPanel.glmKeyPlaceholder": "Z.ai APIキーを入力",
  "apiKeyPanel.glmModelUnavailableOnContract": "現在の契約では利用不可のモデル",
  "apiKeyPanel.header": "APIキー",
  "apiKeyPanel.normalMode": "通常",
  "apiKeyPanel.notSet": "未設定",
  "apiKeyPanel.reasoningEffort": "推論強度",
  "apiKeyPanel.reasoningEffortHigh": "High",
  "apiKeyPanel.reasoningEffortLow": "Low",
  "apiKeyPanel.reasoningEffortMaxFixed": "Max",
  "apiKeyPanel.reasoningEffortMedium": "Medium",
  "apiKeyPanel.reasoningEffortUnset": "未設定",
  "apiKeyPanel.saveKey": "キーを保存",
  "apiKeyPanel.savedStatus": "Saved",
  "apiKeyPanel.savingStatus": "保存中...",
  "apiKeyPanel.set": "設定済",
  "apiKeyPanel.thinkingMode": "思考モード",
  "apiKeyPanel.thinkingModeOn": "思考 (Thinking)",
  "apiKeyPanel.thinkingOnly": "思考専用モデル",
  "openRouterModels.reasoningExtraHigh": "Extra High",
};

export function useGatewayApiTranslation() {
  return {
    t: (key: string): string => JA_DICT[key as GatewayApiKeysI18nKey] ?? key,
    lang: "ja" as const,
  };
}
