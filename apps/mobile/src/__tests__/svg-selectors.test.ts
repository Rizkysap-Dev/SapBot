import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { it } from "node:test";

it("resolves SVG style selectors through the mobile renderer's dependency tree", () => {
  // Use the renderer's own selector engine so a hoisted copy cannot mask a broken adapter.
  const fromSvg = createRequire(createRequire(import.meta.url).resolve("react-native-svg"));
  const select = fromSvg("css-select").default;
  const group = { type: "tag", name: "g", attribs: { id: "icon" }, children: [] as object[] };
  const path = { type: "tag", name: "path", attribs: { class: "accent" }, parent: group, children: [] };
  group.children.push(path, { ...path, attribs: { class: "accent", hidden: "true" } });
  const matches = select("g#icon > path.accent:not([hidden])", [group], { xmlMode: true });
  assert.equal(matches.length, 1);
  assert.equal(matches[0], path);
});
