export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  const clean = path.trim();
  if (clean.startsWith("sapbot://pair") || clean === "/pair" || clean.startsWith("/pair?")) {
    return "/";
  }
  return path;
}
