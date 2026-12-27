import { writeFileSync } from "node:fs";
import path from "node:path";
import { extractFile, listPackage } from "@electron/asar";

// Read the archive after dependency pruning, before signing the application.
export default async function afterPack(context) {
  const resources =
    context.electronPlatformName === "darwin"
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          "Contents",
          "Resources",
        )
      : path.join(context.appOutDir, "resources");
  const archive = path.join(resources, "app.asar");
  const entries = listPackage(archive).map((file) => file.replaceAll("\\", "/").replace(/^\//, ""));
  const components = [];
  for (const file of entries.sort()) {
    if (!/(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(file)) continue;
    // @electron/asar splits paths by platform path.sep, so convert normalized POSIX keys on Windows.
    const archivePath = path.sep === "/" ? file : file.replaceAll("/", path.sep);
    const { name, version, license, repository } = JSON.parse(extractFile(archive, archivePath).toString());
    if (!name || !version) throw new Error(`Missing package identity in ${file}`);
    const prefix = file.slice(0, -"package.json".length);
    const notices = entries.filter(
      (item) =>
        item.startsWith(prefix) &&
        /^(?:licen[cs]e|notice|copying)(?:[.-][^/]*)?$/i.test(item.slice(prefix.length)),
    );
    components.push({
      name,
      version,
      license: license ?? "NOASSERTION",
      source: repository?.url ?? repository ?? `https://registry.npmjs.org/${name}/${version}`,
      file,
      notices,
    });
  }
  if (!components.some((pkg) => pkg.name === "baileys"))
    throw new Error("Missing packaged messaging adapter");
  writeFileSync(
    path.join(resources, "components.json"),
    JSON.stringify({ electron: context.packager.config.electronVersion, components }, null, 2),
  );
}
