const bridgeCode = "// BEGIN bmw-linker-ha bridge\n{\n  const privateFields = new Set([\n    \"accesstoken\", \"refreshtoken\", \"idtoken\", \"token\", \"password\", \"encryptedpassword\",\n    \"authorization\", \"cookie\", \"cookies\", \"gcid\", \"accountid\", \"userid\", \"phonenumber\",\n    \"phone\", \"email\", \"otp\", \"otpcode\", \"clientsecret\", \"apikey\", \"privatekey\",\n    \"digitalkey\", \"credential\", \"credentials\",\n  ]);\n\n  function vehicleFields(key, value) {\n    if (privateFields.has(key.toLowerCase().replace(/[^a-z]/g, \"\"))) return undefined;\n    if (typeof value === \"string\" &&\n      (/^data:/i.test(value) || /[?&](?:access_token|refresh_token|id_token|token|api_key|key)=/i.test(value))) {\n      return undefined;\n    }\n    return value;\n  }\n\n  const pushVehicleState = async (snapshot, trips, webhookUrl) => {\n    if (!isHaWebhookUrl(webhookUrl)) {\n      console.log(\"[My BMW HA] 请填写集成显示的完整 Webhook URL。\");\n      return;\n    }\n\n    const { properties: state, black, ...vehicle } = snapshot;\n    const rawTimestamp = state.lastUpdatedAt;\n    const reportedAt = rawTimestamp ? new Date(rawTimestamp) : null;\n    if (!reportedAt || !Number.isFinite(reportedAt.getTime())) {\n      console.log(\"[My BMW HA] 车辆数据缺少有效的上报时间。\");\n      return;\n    }\n\n    try {\n      const request = new Request(webhookUrl);\n      request.method = \"POST\";\n      request.headers = { \"Content-Type\": \"application/json\" };\n      request.timeoutInterval = 4;\n      request.onRedirect = () => null;\n      request.body = JSON.stringify({\n        version: 2,\n        reported_at: reportedAt.toISOString(),\n        vehicle,\n        state,\n        trips,\n      }, vehicleFields);\n\n      const receipt = await request.loadJSON();\n      if (request.response.statusCode !== 200) throw new Error();\n      if (receipt?.mybmw_bridge === \"updated\") {\n        console.log(\"[My BMW HA] 已更新车辆状态。\");\n      } else if (receipt?.mybmw_bridge === \"unchanged\") {\n        console.log(\"[My BMW HA] 已收到，车辆数据没有更新。\");\n      } else {\n        throw new Error();\n      }\n      return true;\n    } catch {\n      console.log(\"[My BMW HA] 未收到确认，请检查网络、Webhook 地址和车辆数据。\");\n    }\n  };\n\n  function webhookKeyForScript(name) {\n    return \"bmw-linker-ha.webhook-url.\" + name;\n  }\n\n  function isHaWebhookUrl(value) {\n    return /^https?:\\/\\/[^\\s/?#@\\\\]+\\/api\\/webhook\\/[a-f0-9]{64}$/.test(value);\n  }\n\n  function readWebhook(name) {\n    const key = webhookKeyForScript(name);\n    return Keychain.contains(key) ? Keychain.get(key) : \"\";\n  }\n\n  async function configureWebhook(name, allowClear = false) {\n    const alert = new Alert();\n    alert.title = \"Home Assistant Webhook\";\n    alert.message = \"为「\" + name + \"」粘贴 HA 集成生成的完整 Webhook URL。\"\n      + (allowClear ? \"清空后保存可停用推送。\" : \"保存后，同名脚本后续更新会自动复用。\");\n    alert.addSecureTextField(\"Webhook URL\", readWebhook(name));\n    alert.addAction(\"保存\");\n    alert.addCancelAction(\"取消\");\n    if (await alert.presentAlert() !== 0) return false;\n\n    const key = webhookKeyForScript(name);\n    const url = alert.textFieldValue(0).trim();\n    if (!url && allowClear) {\n      if (Keychain.contains(key)) Keychain.remove(key);\n    } else if (isHaWebhookUrl(url)) {\n      Keychain.set(key, url);\n    } else {\n      const invalid = new Alert();\n      invalid.title = \"地址有误\";\n      invalid.message = \"请粘贴 HA 集成显示的完整 Webhook URL。\";\n      invalid.addAction(\"确定\");\n      await invalid.presentAlert();\n      return false;\n    }\n    return true;\n  }\n\n  const scriptName = Script.name();\n  const photoKey = \"bmw-linker-ha.photo-receipt.\" + scriptName;\n  const menuName = \"bmwLinkerHaWebhook\";\n  const maxPhotoBase64Length = 1398104; // Base64 length of the HA endpoint's 1 MiB limit.\n  const webhookStatus = () => isHaWebhookUrl(readWebhook(scriptName)) ? \"已设置\" : \"未设置\";\n\n  function resizePhoto(image, maxDimension) {\n    const { width, height } = image.size;\n    const scale = Math.min(1, maxDimension / Math.max(width, height));\n    const targetWidth = Math.max(1, Math.round(width * scale));\n    const targetHeight = Math.max(1, Math.round(height * scale));\n    const canvas = new DrawContext();\n    canvas.size = new Size(targetWidth, targetHeight);\n    canvas.opaque = false;\n    canvas.respectScreenScale = false;\n    canvas.drawImageInRect(image, new Rect(0, 0, targetWidth, targetHeight));\n    return Data.fromPNG(canvas.getImage());\n  }\n\n  async function pushVehicleImage(widget, image, vin, url) {\n    if (!image?.size || typeof vin !== \"string\" || !isHaWebhookUrl(url)) return;\n\n    try {\n      let photo = resizePhoto(image, 820);\n      let encoded = photo.toBase64String();\n      if (encoded.length > maxPhotoBase64Length) {\n        photo = resizePhoto(image, 500);\n        encoded = photo.toBase64String();\n      }\n      if (encoded.length > maxPhotoBase64Length) return;\n\n      const signature = widget.md5(url + \"\\n\" + vin + \"\\n\" + encoded);\n      const [previousSignature, sentAt] = (Keychain.contains(photoKey) ? Keychain.get(photoKey) : \"\").split(\"|\");\n      if (signature === previousSignature && Date.now() - Number(sentAt) < 86400000) return;\n\n      const request = new Request(url);\n      request.method = \"POST\";\n      request.headers = { \"Content-Type\": \"image/png\", \"X-BMW-VIN\": vin };\n      request.timeoutInterval = 4;\n      request.onRedirect = () => null;\n      request.body = photo;\n      const receipt = await request.loadJSON();\n      if (request.response.statusCode === 200 &&\n          [\"photo_updated\", \"photo_unchanged\"].includes(receipt?.mybmw_bridge)) {\n        Keychain.set(photoKey, signature + \"|\" + Date.now());\n      } else {\n        console.log(\"[My BMW HA] 车型图尚未被 HA 接收，后续预览时会重试。\");\n      }\n    } catch {\n      console.log(\"[My BMW HA] 车型图同步未完成，后续预览时会重试。\");\n    }\n  }\n\n  function attachLegacy() {\n    Widget = class extends Widget {\n      async getAppViewOptions() {\n        const options = await super.getAppViewOptions();\n        return {\n          ...options,\n          settingItems: [\n            {\n              name: menuName,\n              label: \"Home Assistant Webhook\",\n              type: \"cell\",\n              icon: { name: \"house.fill\", color: \"#1699cb\" },\n              needLoading: true,\n              desc: webhookStatus(),\n            },\n            ...options.settingItems,\n          ],\n          onItemClick: async (item, ...args) => {\n            if (item.name !== menuName) return options.onItemClick(item, ...args);\n\n            await configureWebhook(scriptName, true);\n            return { desc: { value: webhookStatus() } };\n          },\n        };\n      }\n\n      async getData(forceRefresh = false) {\n        const data = await super.getData(forceRefresh);\n        if (!forceRefresh && data?.properties && !data.black) {\n          const url = readWebhook(scriptName);\n          if (url) {\n            const trip = this.myBmwHaTrip;\n            const display = {};\n            try {\n              display.name = this.custom_name?.() || undefined;\n              display.licensePlate = this.licensePlate?.() || undefined;\n              display.fuelTankLiters = this.totalFuelLiters?.() || undefined;\n            } catch {\n              // Some versions have different widget preferences.\n            }\n            await pushVehicleState({ ...data, scriptableDisplay: display }, trip?.vin === data.vin ? trip?.report : undefined, url);\n          }\n        }\n        return data;\n      }\n\n      async sustainability(...args) {\n        const vin = args[1];\n        const lastRefresh = this.keyGet(\"VIN_sustainabilityTime\");\n        const result = await super.sustainability(...args);\n        // The upstream cache key has no VIN. Associate the report only when this call refreshes it.\n        if (typeof vin === \"string\" && this.keyGet(\"VIN_sustainabilityTime\") !== lastRefresh) {\n          try {\n            const report = JSON.parse(this.keyGet(\"VIN_sustainabilityres\"));\n            if (report?.status === \"Success\") this.myBmwHaTrip = { vin, report };\n          } catch {\n            // The upstream cache may be unavailable. Vehicle state can still be sent.\n          }\n        }\n        return result;\n      }\n\n      async getVehicleImage(vehicle) {\n        const image = await super.getVehicleImage(vehicle);\n        if (vehicle && !vehicle.black) await pushVehicleImage(this, image, vehicle.vin, readWebhook(scriptName));\n        return image;\n      }\n    };\n  }\n\n  function attachCurrent(widget) {\n    const { widgetMenuFun, mybmwVehicleData, getVehicleViewData, getVehicleImage } = widget;\n    if ([widgetMenuFun, mybmwVehicleData, getVehicleViewData, getVehicleImage].some(\n      (method) => typeof method !== \"function\"\n    )) {\n      console.log(\"[My BMW HA] 当前脚本的车况接口已变化，请检查 setup 版本。\");\n      return;\n    }\n\n    widget.widgetMenuFun = async function (...args) {\n      const sections = await widgetMenuFun.apply(this, args);\n      if (!Array.isArray(sections)) return sections;\n      return [...sections, { menus: [{\n        code: menuName,\n        text: \"Home Assistant Webhook\",\n        img: { icon: \"house.fill\", color: \"#1699cb\" },\n        side: { text: webhookStatus() },\n        reload: true,\n        func: () => configureWebhook(scriptName, true),\n      }] }];\n    };\n\n    let latestVehicle;\n    const reportedViews = new WeakSet();\n    widget.mybmwVehicleData = async function (...args) {\n      const vehicle = await mybmwVehicleData.apply(this, args);\n      latestVehicle = vehicle;\n      return vehicle;\n    };\n\n    widget.getVehicleViewData = async function (mock, ...args) {\n      const view = await getVehicleViewData.call(this, mock, ...args);\n      if (mock || !view || typeof view.vin !== \"string\" || !view.vin) return view;\n      const url = readWebhook(scriptName);\n      if (!url) return view;\n\n      const vehicle = latestVehicle;\n      const state = vehicle?.state;\n      // The display cache fills missing values with zeros. Only send the real report.\n      if (vehicle?.vin !== view.vin || !state?.lastUpdatedAt ||\n          state.lastUpdatedAt !== view.state?.lastUpdatedAt) {\n        if (config.runsInApp) console.log(\"[My BMW HA] 本次预览没有读到可上报的真实车况。\");\n        return view;\n      }\n\n      const { widget: tripSummary, statistics } = vehicle.sustainability ?? {};\n      const trips = tripSummary || statistics ? { widget: tripSummary, statistics } : undefined;\n      const report = {\n        vin: view.vin,\n        brand: view.brand,\n        model: view.model,\n        licensePlate: view.licensePlate,\n        bodyType: view.bodyType,\n        driveTrain: view.driveTrain,\n        hmiVersion: view.hmiVersion,\n        vehicleMappingType: view.vehicleMappingType,\n        attributes: vehicle.attributes,\n        demands: vehicle.demands,\n        properties: state,\n      };\n      if (await pushVehicleState(report, trips, url)) reportedViews.add(view);\n      return view;\n    };\n\n    widget.getVehicleImage = async function (view, ...args) {\n      const image = await getVehicleImage.call(this, view, ...args);\n      if (reportedViews.has(view)) await pushVehicleImage(this, image, view.vin, readWebhook(scriptName));\n      return image;\n    };\n  }\n\n  /* attach bridge */\n}\n// END bmw-linker-ha bridge\n";
const configuredMenu = 'const menuName = "bmwLinkerHaWebhook";';

function webhookKeyForScript(name) {
  return "bmw-linker-ha.webhook-url." + name;
}

function isHaWebhookUrl(value) {
  return /^https?:\/\/[^\s/?#@\\]+\/api\/webhook\/[a-f0-9]{64}$/.test(value);
}

function readWebhook(name) {
  const key = webhookKeyForScript(name);
  return Keychain.contains(key) ? Keychain.get(key) : "";
}

async function configureWebhook(name, allowClear = false) {
  const alert = new Alert();
  alert.title = "Home Assistant Webhook";
  alert.message = "为「" + name + "」粘贴 HA 集成生成的完整 Webhook URL。"
    + (allowClear ? "清空后保存可停用推送。" : "保存后，同名脚本后续更新会自动复用。");
  alert.addSecureTextField("Webhook URL", readWebhook(name));
  alert.addAction("保存");
  alert.addCancelAction("取消");
  if (await alert.presentAlert() !== 0) return false;

  const key = webhookKeyForScript(name);
  const url = alert.textFieldValue(0).trim();
  if (!url && allowClear) {
    if (Keychain.contains(key)) Keychain.remove(key);
  } else if (isHaWebhookUrl(url)) {
    Keychain.set(key, url);
  } else {
    const invalid = new Alert();
    invalid.title = "地址有误";
    invalid.message = "请粘贴 HA 集成显示的完整 Webhook URL。";
    invalid.addAction("确定");
    await invalid.presentAlert();
    return false;
  }
  return true;
}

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
