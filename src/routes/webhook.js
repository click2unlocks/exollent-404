"use strict";

const express = require("express");
const crypto = require("crypto");

const router = express.Router();

let paymentLib = null;
let ordersRoute = null;

try {
  paymentLib = require("../lib/payment");
} catch (e) {
  console.warn("[Webhook] ../lib/payment tidak dimuat:", e.message);
}

try {
  ordersRoute = require("./orders");
} catch (e) {
  console.warn("[Webhook] ./orders tidak dimuat:", e.message);
}

function fallbackVerifySignature(rawBody, signature) {
  const secret = process.env.PAYQRIS_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "";
  if (!secret || !signature) return !secret;
  const cleanSig = String(signature).trim().replace(/^sha256=/i, "");
  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const expectedB64 = crypto.createHmac("sha256", secret).update(rawBody).digest("base64");
  return cleanSig === expectedHex || cleanSig === expectedB64;
}

router.get("/payqris", (req, res) => {
  return res.status(200).json({ ok: true, endpoint: "/api/webhook/payqris" });
});

router.post("/payqris", async (req, res) => {
  try {
    const signature =
      req.headers["x-signature"] ||
      req.headers["x-callback-signature"] ||
      req.headers["x-payqris-signature"] ||
      "";

    const rawBody =
      req.rawBody && Buffer.isBuffer(req.rawBody)
        ? req.rawBody.toString("utf8")
        : typeof req.body === "string"
        ? req.body
        : JSON.stringify(req.body || {});

    const isValid =
      paymentLib && typeof paymentLib.verifyWebhookSignature === "function"
        ? paymentLib.verifyWebhookSignature(req.rawBody || rawBody, signature)
        : fallbackVerifySignature(rawBody, signature);

    if (!isValid) {
      return res.status(401).json({ error: "Invalid webhook signature" });
    }

    const bodyObj =
      typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const payload = bodyObj.data && typeof bodyObj.data === "object" ? bodyObj.data : bodyObj;
    const eventName = String(bodyObj.event || payload.event || "").toLowerCase();

    const orderId =
      payload.reference_id || payload.order_id || payload.merchant_ref || payload.invoice_id || "";
    const status = String(payload.status || "").toUpperCase();
    const paidAmount = Number(payload.amount || payload.total_amount || 0);

    // Jika ini tes webhook dari dashboard tanpa orderId, balas 200 agar tidak dianggap gagal
    if (!orderId && eventName.includes("test")) {
      return res.status(200).json({ ok: true, test: true });
    }

    if (!orderId) {
      return res.status(400).json({ error: "reference_id tidak ditemukan pada payload" });
    }

    if (
      (status === "PAID" || status === "SUCCESS" || status === "SETTLED") &&
      ordersRoute &&
      typeof ordersRoute.fulfillOrderAtomically === "function"
    ) {
      await ordersRoute.fulfillOrderAtomically(orderId, paidAmount);
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[Webhook Error]", err);
    return res.status(500).json({ error: err.message || "Internal webhook error" });
  }
});

module.exports = router;
