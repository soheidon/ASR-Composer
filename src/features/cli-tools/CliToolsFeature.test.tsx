import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  CliToolsSettingsPanel,
  type CliToolsClient,
  type CliToolInfo,
  type NodePrerequisiteStatus,
  type AntigravityCliPreflightStatus,
} from "./index";

function makeMockClient(): CliToolsClient {
  const nodeStatus: NodePrerequisiteStatus = {
    node_installed: true,
    node_version: "22.14.0",
    node_major_version: 22,
    node_path: "C:\\Program Files\\nodejs\\node.exe",
    npm_installed: true,
    npm_version: "10.9.0",
    npm_path: "C:\\Program Files\\nodejs\\npm.cmd",
    node_npm_ready: true,
    gemini_node_ready: true,
    message: null,
  };
  const cliTools: CliToolInfo[] = [
    {
      name: "codex",
      display_name: "Codex CLI",
      installed: true,
      path: "C:\\npm\\codex.cmd",
      installed_version: "0.174.0",
      latest_version: null,
      latest_checked_at: null,
      package_name: "@openai/codex",
      is_preview: false,
      update_available: false,
      check_id: null,
      prerequisite_error: null,
      status: "installed",
    },
    {
      name: "dsh",
      display_name: "DeepSeek Harness",
      installed: false,
      path: null,
      installed_version: null,
      latest_version: null,
      latest_checked_at: null,
      package_name: "deepseek-harness",
      is_preview: false,
      update_available: false,
      check_id: null,
      prerequisite_error: null,
      status: "not_installed",
    },
  ];
  const agyStatus: AntigravityCliPreflightStatus = {
    is_dev_channel: false,
    installed: true,
    path: "C:\\agy\\agy.exe",
    sha256: "abc",
    installed_version: "1.0.0",
    readiness: "ready",
    auth_status: "authenticated",
    can_launch_login: false,
    reasons: [],
    profile_retention_notice: "",
  };

  return {
    getNodePrerequisitesStatus: vi.fn().mockResolvedValue(nodeStatus),
    openNodeDownloadPage: vi.fn().mockResolvedValue(undefined),
    checkNodeWingetStatus: vi.fn(),
    runNodeWingetAction: vi.fn(),
    runNodeNpmUninstall: vi.fn(),
    checkNpmLatestStatus: vi.fn(),
    runNpmLatestUpgrade: vi.fn(),
    getCliToolsStatus: vi.fn().mockResolvedValue(cliTools),
    getCliAuthStatus: vi.fn().mockResolvedValue([]),
    checkCliToolsLatestVersion: vi.fn().mockResolvedValue(cliTools),
    installCliTool: vi.fn(),
    updateCliTool: vi.fn(),
    recoverCliToolState: vi.fn(),
    launchCliAuth: vi.fn().mockResolvedValue(undefined),
    testDshApiConnection: vi.fn(),
    getAntigravityCliStatus: vi.fn().mockResolvedValue(agyStatus),
    checkAntigravityCliLatestVersion: vi.fn().mockResolvedValue(agyStatus),
    updateAntigravityCli: vi.fn().mockResolvedValue(agyStatus),
  };
}

describe("features/cli-tools portability props", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("injects custom CliToolsClient and filters out disabled tools including antigravity", async () => {
    const client = makeMockClient();

    render(
      <CliToolsSettingsPanel
        client={client}
        enabledTools={["codex"]}
        showNodePrerequisites={true}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("cli-tool-item-codex")).toBeInTheDocument();
    });

    expect(screen.getByTestId("node-prerequisites-card")).toBeInTheDocument();
    expect(screen.queryByTestId("cli-tool-item-dsh")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cli-tool-row-antigravity_cli")).not.toBeInTheDocument();
    expect(client.getNodePrerequisitesStatus).toHaveBeenCalledTimes(1);
    expect(client.getCliToolsStatus).toHaveBeenCalledTimes(1);
    expect(client.getAntigravityCliStatus).not.toHaveBeenCalled();
  });

  it("suppresses NodePrerequisitesCard and npm tool fetches when showNodePrerequisites=false and only antigravity is enabled", async () => {
    const client = makeMockClient();

    render(
      <CliToolsSettingsPanel
        client={client}
        enabledTools={["antigravity"]}
        showNodePrerequisites={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("cli-tool-row-antigravity_cli")).toBeInTheDocument();
    });

    expect(screen.queryByTestId("node-prerequisites-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cli-tool-item-codex")).not.toBeInTheDocument();
    expect(client.getNodePrerequisitesStatus).not.toHaveBeenCalled();
    expect(client.getCliToolsStatus).not.toHaveBeenCalled();
    expect(client.getCliAuthStatus).not.toHaveBeenCalled();
    expect(client.getAntigravityCliStatus).toHaveBeenCalledTimes(1);
  });

  it("shows uninstall button for unmanaged Node.js install, passes modal options, and updates status after uninstall", async () => {
    const client = makeMockClient();
    client.checkNodeWingetStatus = vi.fn().mockResolvedValue({
      status: "unmanaged_install",
      winget_available: true,
      package_id: "OpenJS.NodeJS.LTS",
      installed_version: "16.17.1",
      available_version: null,
      checked_at: "2026-12-17T00:00:00Z",
      can_install: false,
      can_upgrade: false,
      fallback_download_recommended: true,
      error_detail: null,
    });
    client.checkNpmLatestStatus = vi.fn().mockResolvedValue({
      status: "node_incompatible",
      installed_version: "8.15.0",
      latest_version: "11.0.0",
      required_node_engines: "^22.22.2 || ^24.15.0 || >=26.0.0",
      node_version: "16.17.1",
      checked_at: "2026-12-17T00:00:00Z",
      can_upgrade: false,
      error_detail: null,
    });
    client.runNodeNpmUninstall = vi.fn().mockResolvedValue({
      outcome: "uninstalled",
      exit_code: 0,
      method: "msi",
      before_node_version: "16.17.1",
      before_npm_version: "8.15.0",
      npm_cleaned: true,
      restart_recommended: false,
      prerequisites: {
        node_installed: false,
        node_version: null,
        node_major_version: null,
        node_path: null,
        npm_installed: false,
        npm_version: null,
        npm_path: null,
        node_npm_ready: false,
        gemini_node_ready: false,
        message: null,
        npm_global_prefix: null,
      },
      detail: null,
    });

    const { fireEvent } = await import("@testing-library/react");
    render(
      <CliToolsSettingsPanel
        client={client}
        enabledTools={["codex"]}
        showNodePrerequisites={true}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("btn-uninstall-node-npm")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-check-node-npm-updates"));
    await waitFor(() => {
      expect(screen.getByTestId("node-winget-fallback-banner")).toBeInTheDocument();
    });

    // Open uninstall modal
    fireEvent.click(screen.getByTestId("btn-uninstall-node-npm"));
    const globalNpmCheckbox = screen.getByTestId("checkbox-uninstall-clean-global-npm") as HTMLInputElement;
    const cacheCheckbox = screen.getByTestId("checkbox-uninstall-clean-cache") as HTMLInputElement;
    expect(globalNpmCheckbox.checked).toBe(true);
    expect(cacheCheckbox.checked).toBe(false);

    // Toggle cache checkbox on, then confirm
    fireEvent.click(cacheCheckbox);
    expect(cacheCheckbox.checked).toBe(true);

    client.checkNodeWingetStatus = vi.fn().mockResolvedValue({
      status: "not_installed",
      winget_available: true,
      package_id: "OpenJS.NodeJS.LTS",
      installed_version: null,
      available_version: "22.14.0",
      checked_at: "2026-12-17T00:01:00Z",
      can_install: true,
      can_upgrade: false,
      fallback_download_recommended: false,
      error_detail: null,
    });

    fireEvent.click(screen.getByTestId("btn-node-npm-confirm"));

    await waitFor(() => {
      expect(client.runNodeNpmUninstall).toHaveBeenCalledWith({
        clean_global_npm: true,
        clean_npm_cache_and_packages: true,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("node-npm-uninstall-result")).toHaveAttribute("data-outcome", "uninstalled");
      expect(screen.getByTestId("btn-install-node-npm")).toBeInTheDocument();
    });
  });
});
