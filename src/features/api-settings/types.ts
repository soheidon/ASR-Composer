import type { ProviderConfigState } from "../../provider-config-save";

export type ApiSettingsStatusBadgeLabel =
  | "未設定"
  | "設定済み"
  | "一時設定"
  | "接続確認済み"
  | "接続エラー"
  | "認証エラー";

export interface SaveProviderSecretResult {
  persisted: boolean;
  warning?: string;
}

export interface ApiSettingsDialogOptions {
  title: string;
  message: string;
  type: "error" | "success" | "info";
}

export interface ApiSettingsHost {
  invokeTauri: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
  isNavigationCurrent: (navGeneration?: number) => boolean;
  showAppDialog: (options: ApiSettingsDialogOptions) => Promise<void>;
  setStatusBadge: (el: HTMLElement | null, label: ApiSettingsStatusBadgeLabel) => void;
  showAutoSaveStatus: (item: HTMLElement, message: string) => void;
  populateModelSelect: (
    select: HTMLSelectElement,
    models: string[],
    preferredModels: string[],
    currentModel: string | null,
    allowManualModel: boolean,
  ) => void;
  providerConfigState: ProviderConfigState;
  saveProviderConfigFromSection: (providerId: string, section: HTMLElement) => Promise<boolean>;
  refreshGoogleAuthAndProjects?: (item: HTMLElement) => void;
  bindGoogleSttAutoSaveFields?: (item: HTMLElement, providerId: string) => void;
}

export interface MountProviderApiSettingsOptions {
  navGeneration?: number;
  onAfterBind?: (container: ParentNode) => void;
}
