import os from "node:os";
import path from "node:path";

export interface ResolvedDesktopPaths {
  isDevMode: boolean;
  appName: string;
  userDataDir: string;
  workspaceRoot: string;
  bridgePort: number;
}

export function resolveDesktopPaths(options: {
  isPackaged: boolean;
  appDataDir: string;
  defaultUserDataDir: string;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
}): ResolvedDesktopPaths {
  const env = options.env ?? process.env;
  const home = options.homedir ?? os.homedir();
  const isDevMode = !options.isPackaged;

  const explicitDataDir = env.SAPBOT_DATA_DIR?.trim();
  const explicitWorkspaceDir = env.SAPBOT_WORKSPACE_DIR?.trim();
  const rawPort = env.SAPBOT_BRIDGE_PORT?.trim();
  const parsedPort = rawPort ? Number(rawPort) : Number.NaN;

  const userDataDir = explicitDataDir
    ? path.resolve(explicitDataDir)
    : isDevMode
      ? path.join(options.appDataDir, "SapBot-Dev")
      : options.defaultUserDataDir;

  const workspaceRoot = explicitWorkspaceDir
    ? path.resolve(explicitWorkspaceDir)
    : isDevMode
      ? path.join(home, "SapBot-Dev")
      : path.join(home, "SapBot");

  const bridgePort =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
      ? parsedPort
      : isDevMode
        ? 4821
        : 4820;

  return {
    isDevMode,
    appName: isDevMode ? "SapBot (Dev)" : "SapBot",
    userDataDir,
    workspaceRoot,
    bridgePort,
  };
}
