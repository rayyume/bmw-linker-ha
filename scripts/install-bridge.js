const bridgeCode = /* generated bridge */ null;
const configuredMenu = 'const menuName = "bmwLinkerHaWebhook";';

/* webhook settings */

function scriptFolders() {
  const local = FileManager.local();
  const folders = [{ manager: local, path: local.documentsDirectory() }];
  let cloud;
  try {
    cloud = FileManager.iCloud();
    const cloudPath = cloud.documentsDirectory();
    if (cloudPath) folders.push({ manager: cloud, path: cloudPath });
  } catch {
    // The device may have iCloud Drive disabled.
  }

  const scriptDirectory = module.filename.slice(0, module.filename.lastIndexOf("/"));
  if (scriptDirectory) {
    const manager = cloud && local.isFileStoredIniCloud(module.filename) ? cloud : local;
    folders.unshift({ manager, path: scriptDirectory });
  }
  const unique = new Map();
  for (const folder of folders) {
    const key = folder.path.replace(/^\/private(?=\/var\/)/, "").replace(/\/+$/, "");
    if (!unique.has(key)) unique.set(key, folder);
  }
  return [...unique.values()];
}

function locateScript(name, folders) {
  const found = folders
    .map(({ manager, path }) => ({ manager, path: manager.joinPath(path, name + ".js") }))
    .filter(({ manager, path }) =>
      path !== module.filename && manager.fileExists(path) && !manager.isDirectory(path));
  if (found.length === 0) {
    throw new Error("找不到「" + name + "」。请输入 Scriptable 中显示的完整脚本名称。");
  }
  if (found.length > 1) {
    throw new Error("发现多份同名脚本「" + name + "」。请先给不同车辆的脚本设置不同名称。");
  }
  return { name, ...found[0] };
}

async function chooseScript() {
  const folders = scriptFolders();
  const helperNames = new Set(["bmw-linker-ha-setup", "bmw-linker-ha-bridge", "bmw-linker-ha-inline"]);
  const names = new Set();
  for (const { manager, path } of folders) {
    let files;
    try {
      if (!manager.fileExists(path)) continue;
      files = manager.listContents(path);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!/^bmw-linker.*\.js$/i.test(file)) continue;
      const name = file.slice(0, -3);
      const filePath = manager.joinPath(path, file);
      if (
        !helperNames.has(name.toLowerCase()) &&
        filePath !== module.filename &&
        !manager.isDirectory(filePath)
      ) {
        names.add(name);
      }
    }
  }

  const suggested = [...names].sort((left, right) => left.localeCompare(right));
  const chooser = new Alert();
  chooser.title = "选择要安装或恢复桥接的脚本";
  for (const name of suggested) chooser.addAction(name);
  chooser.addAction("手工输入脚本名");
  chooser.addCancelAction("取消");
  const action = await chooser.presentSheet();
  if (action < 0) return null;
  if (action < suggested.length) return locateScript(suggested[action], folders);

  const prompt = new Alert();
  prompt.title = "输入 Scriptable 脚本名称";
  prompt.addTextField("例如 宝马 i4");
  prompt.addAction("继续");
  prompt.addCancelAction("取消");
  if (await prompt.presentAlert() !== 0) return null;
  const name = prompt.textFieldValue(0).trim().replace(/\.js$/i, "");
  if (!name || /[/\\\u0000-\u001f]/.test(name) || helperNames.has(name.toLowerCase())) {
    throw new Error("请输入 BMW 脚本名称，填写 Scriptable 列表里显示的名称即可。");
  }
  return locateScript(name, folders);
}

function findBridgeEntry(source) {
  const legacy = [...source.matchAll(/^[ \t]*await\s+new\s+Widget\s*\(\s*Script\.name\s*\(\s*\)\s*,\s*\{/gm)];
  if (
    legacy.length === 1 &&
    /\bclass\s+Widget\s+extends\s+BaseWidget\b/.test(source) &&
    /\basync\s+getAppViewOptions\s*\(/.test(source) &&
    /\basync\s+getData\s*\(/.test(source)
  ) {
    return { index: legacy[0].index, attach: "attachLegacy();" };
  }

  const startup = /(^|[;\r\n])[ \t]*(await\s+([A-Za-z_$][\w$]*)\.run\s*\(\s*\)\s*;?)[ \t\r\n]*$/.exec(source);
  if (!startup) return null;
  const widget = startup[3].replace(/\$/g, "\\$");
  const declaration = new RegExp(
    "(?:^|[;}\\r\\n])\\s*(?:var|let|const)\\s+" + widget +
    "\\s*=\\s*new\\s+[A-Za-z_$][\\w$]*(?:\\s*\\(\\s*\\))?\\s*;",
  );
  const methods = ["widgetMenuFun", "mybmwVehicleData", "getVehicleViewData", "getVehicleImage"];
  if (!declaration.test(source) || !methods.every((name) =>
    new RegExp("(?:^|[;{}\\r\\n])\\s*" + name + "\\s*=\\s*async\\b").test(source)
  )) return null;

  return { index: startup.index + startup[1].length, attach: "attachCurrent(" + startup[3] + ");" };
}

function addBridge(original) {
  // Remove the exact module call from the previous installation guide.
  const oldModuleCall = /^([ \t]*let data = await this\.getData\(\);\r?\n)[ \t]*if \(data\?\.properties && !data\.black\) \{\r?\n[ \t]*try \{\r?\n[ \t]*await importModule\("(?:bmw-linker-ha-bridge|scriptable-bridge)"\)\.pushVehicleState\(data\.properties\);\r?\n[ \t]*\} catch \{\r?\n[ \t]*console\.log\("\[My BMW HA\] 无法调用发送脚本，请检查脚本名称。"\);\r?\n[ \t]*\}\r?\n[ \t]*\}\r?\n/m;
  let updated = original.replace(oldModuleCall, "$1");
  const entry = findBridgeEntry(updated);
  if (!entry) {
    throw new Error("这个 bmw-linker 版本的入口与安装器不匹配，原脚本已保留。");
  }

  const lineEnding = updated.includes("\r\n") ? "\r\n" : "\n";
  const patch = bridgeCode.trimEnd().replace("/* attach bridge */", entry.attach).replace(/\n/g, lineEnding);
  let { index } = entry;
  const beforeStartup = updated.slice(0, index);
  if (updated.includes(configuredMenu)) {
    const managed = [...beforeStartup.matchAll(
      /^\/\/ BEGIN bmw-linker-ha bridge\r?\n[\s\S]*?^\/\/ END bmw-linker-ha bridge\r?\n\r?\n?/gm,
    )];
    const legacyStarts = [...beforeStartup.matchAll(
      /^\/\/ (?:Installed by bmw-linker-ha-setup before the widget starts\.|Generated by scripts\/build-inline-bridge\.mjs\.)\r?$/gm,
    )];
    if (managed.length === 1 && legacyStarts.length === 0 && managed[0][0].includes(configuredMenu)) {
      const { index: start } = managed[0];
      return updated.slice(0, start) + patch + lineEnding + updated.slice(start + managed[0][0].length);
    }
    if (managed.length === 0 && legacyStarts.length === 1) {
      const { index: start } = legacyStarts[0];
      const legacy = beforeStartup.slice(start);
      if (legacy.includes(configuredMenu) && /\n      return data;\r?\n    \}\r?\n  \};\r?\n\}\s*$/.test(legacy)) {
        updated = updated.slice(0, start) + updated.slice(index);
        index = start;
      }
    }
  }
  if (/pushVehicleState|HA_WEBHOOK_URL|\[My BMW HA\]|bmwLinkerHaWebhook/.test(updated)) {
    throw new Error("检测到其他版本的桥接代码。安装器已保留原脚本，请先用未加桥接的 bmw-linker 运行安装。");
  }
  const separator = index && updated[index - 1] !== "\n" ? lineEnding : "";
  return updated.slice(0, index) + separator + patch + lineEnding + updated.slice(index);
}

async function installBridge() {
  const script = await chooseScript();
  if (!script) return;
  const { manager, name, path } = script;
  if (manager.isFileStoredIniCloud(path)) await manager.downloadFileFromiCloud(path);
  const original = manager.readString(path);
  const updated = addBridge(original);
  const reuseWebhook = isHaWebhookUrl(readWebhook(name));
  if (!reuseWebhook && !await configureWebhook(name)) return;

  if (updated !== original) {
    if (manager.readString(path) !== original) {
      throw new Error("安装期间所选脚本内容发生变化，请关闭编辑器后重试。");
    }
    try {
      manager.writeString(path, updated);
      if (manager.readString(path) !== updated) throw new Error("安装校验失败");
    } catch {
      try {
        manager.writeString(path, original);
        if (manager.readString(path) !== original) throw new Error("恢复校验失败");
      } catch {
        throw new Error("写入和自动恢复失败，请重新导入原来的「" + name + "」。");
      }
      throw new Error("安装未完成，原脚本已恢复。");
    }
  }

  const status = reuseWebhook ? "已复用保存的 Webhook 地址。" : "已保存 Webhook 地址。";
  return "「" + name + "」的桥接已就绪。" + status + "请打开该脚本预览真实车况。";
}

const result = new Alert();
try {
  result.title = "安装完成";
  result.message = await installBridge();
} catch (error) {
  result.title = "安装未完成";
  result.message = error.message;
}
if (result.message) {
  result.addAction("确定");
  await result.presentAlert();
}
