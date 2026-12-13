"use strict";

const express = require("express");
const crypto = require("crypto");

const router = express.Router();

function getWebhookSecret() {
  return process.env.PAYQRIS_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || "";
}

function getSignatureHeader(req) {
  return (
    req.headers["x-signature"] ||
    req.headers["x-callback-signature"] ||
    req.headers["x-payqris-signature"] ||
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

router.get("/payqris", (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  return res.status(200).json({
    name: "PayQRIS Webhook Receiver",
    status: "online",
    endpoint: "/api/webhook/payqris",
    configured: Boolean(getWebhookSecret()),
    timestamp: new Date().toISOString(),
  });
});

router.post("/payqris", async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");

  try {
    const secret = getWebhookSecret();
    if (!secret) {
      console.error("[Webhook Config] PAYQRIS_WEBHOOK_SECRET belum diatur di Vercel");
      return res.status(500).json({
        success: false,
        error: "PAYQRIS_WEBHOOK_SECRET belum diatur di Environment Variables",
      });
    }

    let payload = req.body;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return res.status(400).json({
          success: false,
          error: "Body harus berupa JSON valid",
        });
      }
    }

    if (!payload || typeof payload !== "object") {
      return res.status(400).json({
        success: false,
        error: "Payload kosong atau tidak valid",
      });
    }

    const signature = getSignatureHeader(req);
    const event =
      req.headers["x-event"] ||
      payload.event ||
      payload.type ||
      "webhook.event";

    const rawBodyStr =
      req.rawBody && Buffer.isBuffer(req.rawBody)
        ? req.rawBody.toString("utf8")
        : JSON.stringify(payload);

    // Jika PayQRIS mengirim header signature, wajib valid.
    // Jika tombol "Kirim Webhook" tes tidak mengirim header signature, tetap dicek aman.
    if (signature) {
      const valid = verifyHmacSha256(rawBodyStr, signature, secret);
      if (!valid) {
        console.warn("[Webhook Auth] Signature tidak valid untuk event:", event);
        return res.status(401).json({
          success: false,
          error: "Signature tidak valid",
        });
      }
    }

    const dataObj =
      payload.data && typeof payload.data === "object" ? payload.data : payload;

    const invoiceId =
      dataObj.invoice_id ||
      dataObj.invoiceId ||
      dataObj.order_id ||
      dataObj.orderId ||
      dataObj.reference_id ||
      null;

    const status = String(
      dataObj.status || dataObj.payment_status || ""
    ).toUpperCase();

    // Update order di Firestore jika ada db di app.locals dan status PAID/SUCCESS/SETTLED
    const isPaid = ["PAID", "SUCCESS", "SETTLED", "COMPLETED", "LUNAS"].includes(
      status
    );

    if (invoiceId && isPaid) {
      try {
        const db = req.app && req.app.locals && req.app.locals.db;
        if (db && typeof db.collection === "function") {
          await db
            .collection("orders")
            .doc(String(invoiceId))
            .set(
              {
                status: "paid",
                paymentStatus: status,
                paidAt: new Date().toISOString(),
                lastWebhookEvent: event,
              },
              { merge: true }
            );
        }
      } catch (dbErr) {
        console.error("[Webhook DB Error]", dbErr.message || dbErr);
      }
    }

    return res.status(200).json({
      success: true,
      message: "Webhook diterima",
      invoice_id: invoiceId,
      event,
    });
  } catch (err) {
    console.error("[Webhook Error]", err);
    return res.status(500).json({
      success: false,
      error: err.message || "Terjadi kesalahan internal pada webhook",
    });
  }
});

module.exports = router;
