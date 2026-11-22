import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const bundleIdOverride = env?.EXPO_IOS_BUNDLE_ID?.trim();
  return {
    ...config,
    name: config.name ?? "SapBot",
    slug: config.slug ?? "sapbot",
    ios: {
      ...config.ios,
      ...(bundleIdOverride ? { bundleIdentifier: bundleIdOverride } : {}),
    },
  };
};
