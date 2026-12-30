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
