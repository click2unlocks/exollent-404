"use strict";

const express = require("express");
const crypto = require("crypto");

const router = express.Router();

let paymentLib = null;
let ordersMod = null;

try {
  paymentLib = require("../lib/payment");
} catch (e) {
  console.warn("[Webhook] ../lib/payment tidak dimuat:", e.message || e);
}

try {
  ordersMod = require("./orders");
} catch (e) {
  console.warn("[Webhook] ./orders tidak dimuat:", e.message || e);
}

function getWebhookSecret() {
  return process.env.PAYQRIS_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "";
}

function getSignatureHeader(req) {
  return (
    req.headers["x-signature"] ||
    req.headers["x-callback-signature"] ||
    req.headers["x-payqris-signature"] ||
    req.headers["x-hmac-signature"] ||
    ""
  );
}

function verifyHmacSha256(rawBodyStr, signature, secret) {
  if (!secret || !signature) return false;

  const cleanSig = String(signature).trim().replace(/^sha256=/i, "");
  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBodyStr)
    .digest("hex");
  const expectedBase64 = crypto
    .createHmac("sha256", secret)
    .update(rawBodyStr)
    .digest("base64");

  const sigBuf = Buffer.from(cleanSig);
  const hexBuf = Buffer.from(expectedHex);
  const b64Buf = Buffer.from(expectedBase64);

  if (sigBuf.length === hexBuf.length && crypto.timingSafeEqual(sigBuf, hexBuf)) {
    return true;
  }
  if (sigBuf.length === b64Buf.length && crypto.timingSafeEqual(sigBuf, b64Buf)) {
    return true;
  }
  return false;
}

router.get("/payqris", (_req, res) => {
  return res.status(200).json({
    ok: true,
    service: "PayQRIS Webhook Receiver",
    endpoint: "/api/webhook/payqris",
    webhookSecretConfigured: Boolean(getWebhookSecret()),
    timestamp: new Date().toISOString(),
  });
});

router.post("/payqris", async (req, res) => {
  try {
    const secret = getWebhookSecret();
    const signature = getSignatureHeader(req);

    const rawBodyStr =
      typeof req.rawBody === "string"
        ? req.rawBody
        : req.rawBodyBuffer && Buffer.isBuffer(req.rawBodyBuffer)
        ? req.rawBodyBuffer.toString("utf8")
        : typeof req.body === "string"
        ? req.body
        : JSON.stringify(req.body || {});

    if (secret && signature) {
      let valid = false;
      if (paymentLib && typeof paymentLib.verifyWebhookSignature === "function") {
        try {
          valid = Boolean(
            paymentLib.verifyWebhookSignature(
              req.rawBodyBuffer || rawBodyStr,
              signature,
              secret
            )
          );
        } catch {
          valid = verifyHmacSha256(rawBodyStr, signature, secret);
        }
      } else {
        valid = verifyHmacSha256(rawBodyStr, signature, secret);
      }

      if (!valid) {
        console.warn("[Webhook Auth] Signature tidak valid");
        return res.status(401).json({
          ok: false,
          error: "Invalid webhook signature",
        });
      }
    }

    let bodyObj = req.body;
    if (typeof bodyObj === "string") {
      try {
        bodyObj = bodyObj.trim() ? JSON.parse(bodyObj) : {};
      } catch {
        return res.status(400).json({
          ok: false,
          error: "Body harus berupa JSON valid",
        });
      }
    }

    if (!bodyObj || typeof bodyObj !== "object") {
      return res.status(400).json({
        ok: false,
        error: "Payload kosong atau tidak valid",
      });
    }

    const payload =
      bodyObj.data && typeof bodyObj.data === "object" ? bodyObj.data : bodyObj;
    const eventName = String(
      req.headers["x-event"] || bodyObj.event || payload.event || "webhook.event"
    ).toLowerCase();

    const orderId =
      payload.reference_id ||
      payload.order_id ||
      payload.merchant_ref ||
      payload.invoice_id ||
      "";
    const status = String(payload.status || "").toUpperCase();
    const paidAmount = Number(payload.amount || payload.total_amount || 0);

    if (!orderId && eventName.includes("test")) {
      return res.status(200).json({
        ok: true,
        test: true,
        event: eventName,
      });
    }

    if (!orderId) {
      return res.status(200).json({
        ok: true,
        ignored: true,
        reason: "No order identifier in payload",
        event: eventName,
      });
    }

    const isPaid = ["PAID", "SUCCESS", "SETTLED", "COMPLETED", "LUNAS"].includes(
      status
    );

    if (isPaid) {
      const fulfillFn =
        ordersMod && typeof ordersMod.fulfillOrderAtomically === "function"
          ? ordersMod.fulfillOrderAtomically
          : null;

      if (fulfillFn) {
        await fulfillFn(orderId, paidAmount);
      } else if (req.app && req.app.locals && req.app.locals.db) {
        await req.app.locals.db
          .collection("orders")
          .doc(String(orderId))
          .set(
            {
              status: "PAID",
              paidAmount,
              paidAt: new Date().toISOString(),
              lastWebhookEvent: eventName,
            },
            { merge: true }
          );
      }
    }

    return res.status(200).json({
      ok: true,
      orderId,
      status: status || "RECEIVED",
    });
  } catch (err) {
    console.error("[Webhook Error]", err);
    return res.status(500).json({
      ok: false,
      error: err.message || "Internal webhook error",
    });
  }
});

module.exports = router;
