"use strict";

const express = require("express");
const { handleTelegramUpdate, sendTelegramMessage } = require("../lib/telegram");

const router = express.Router();

router.get("/webhook", (_req, res) => {
  return res.status(200).json({
    ok: true,
    service: "Telegram Bot Webhook Receiver",
    endpoint: "/api/telegram/webhook",
    tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    adminIdConfigured: Boolean(process.env.TELEGRAM_ADMIN_ID),
  });
});

router.post("/webhook", async (req, res) => {
  try {
    await handleTelegramUpdate(req.body);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[Telegram Webhook Error]", err);
    try {
      const chatId =
        req.body?.message?.chat?.id ||
        req.body?.edited_message?.chat?.id ||
        process.env.TELEGRAM_ADMIN_ID;
      if (chatId) {
        await sendTelegramMessage(
          String(chatId),
          `⚠️ Error bot: ${err.message || err}`
        );
      }
    } catch (_e) {}
    return res.status(200).json({ ok: true });
  }
});

router.post("/setup-webhook", async (req, res) => {
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      return res.status(400).json({ error: "TELEGRAM_BOT_TOKEN belum diatur." });
    }

    const baseUrl = String(
      req.body?.url || process.env.APP_BASE_URL || ""
    ).replace(/\/+$/, "");
    if (!baseUrl) {
      return res.status(400).json({ error: "APP_BASE_URL atau url wajib diisi." });
    }

    const webhookUrl = baseUrl.endsWith("/api/telegram/webhook")
      ? baseUrl
      : `${baseUrl}/api/telegram/webhook`;

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: webhookUrl }),
    });
    const tgData = await tgRes.json();

    return res.json({
      ok: Boolean(tgData.ok),
      webhookUrl,
      telegram: tgData,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
