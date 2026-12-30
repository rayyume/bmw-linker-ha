import { readFileSync, writeFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const bridgePlaceholder = "/* generated bridge */ null";
const settingsPlaceholder = "/* webhook settings */";
const installer = read("./install-bridge.js");
const patch = read("./webhook-patch.js");
if (!installer.includes(bridgePlaceholder) || !installer.includes(settingsPlaceholder) ||
    !patch.includes("  " + settingsPlaceholder)) {
  throw new Error("Expected bridge and Webhook settings placeholders");
}

const settings = read("./webhook-settings.js").trimEnd();
const indentedSettings = settings.split("\n").map((line) => line ? "  " + line : line).join("\n");
const bridge = patch.replace("  " + settingsPlaceholder, () => indentedSettings);
const script = installer
  .replace(settingsPlaceholder, () => settings)
  .replace(bridgePlaceholder, () => JSON.stringify(bridge));
writeFileSync(new URL("../bmw-linker-ha-setup.js", import.meta.url), script);

const scriptable = {
  always_run_in_app: true,
  icon: { color: "blue", glyph: "mobile-alt" },
  name: "bmw-linker-ha-setup",
  script,
  share_sheet_inputs: [],
};
writeFileSync(
  new URL("../bmw-linker-ha-setup.scriptable", import.meta.url),
  JSON.stringify(scriptable, null, 2) + "\n",
);
