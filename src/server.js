"use strict";

require("dotenv").config();

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;
app.locals.mountErrors = [];

let db = null;
let admin = null;

try {
  const fbAdmin = require("./lib/firebase-admin");
  db = fbAdmin.db || null;
  admin = fbAdmin.admin || null;
  if (db) {
    app.locals.db = db;
  }
} catch (err) {
  console.error("[Firebase Admin Init Error]", err.message || err);
  app.locals.mountErrors.push({
    target: "./lib/firebase-admin",
    error: err.message || String(err),
  });
}

let handleTelegramUpdate = null;
let sendTelegramMessage = null;

try {
  const tgLib = require("./lib/telegram");
  handleTelegramUpdate = tgLib.handleTelegramUpdate;
  sendTelegramMessage = tgLib.sendTelegramMessage;
} catch (err) {
  console.error("[Telegram Lib Load Error]", err.message || err);
  app.locals.mountErrors.push({
    target: "./lib/telegram",
    error: err.message || String(err),
  });
}

app.use(cors());

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString("utf8");
      req.rawBodyBuffer = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
  if (typeof res.status !== "function") {
    res.status = function (code) {
      res.statusCode = code;
      return res;
    };
  }
  if (typeof res.json !== "function") {
    res.json = function (data) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(data));
      return res;
    };
  }
  if (typeof req.body === "string" && req.body.trim()) {
    try {
      req.body = JSON.parse(req.body);
    } catch {
      // Biarkan string mentah jika bukan JSON valid
    }
  }
  next();
});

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

// Endpoint Webhook PayQRIS langsung di server.js agar selalu terbundel di Vercel
app.get("/api/webhook/payqris", (_req, res) => {
  return res.status(200).json({
    ok: true,
    service: "PayQRIS Webhook Receiver",
    endpoint: "/api/webhook/payqris",
    webhookSecretConfigured: Boolean(getWebhookSecret()),
    timestamp: new Date().toISOString(),
  });
});

app.post("/api/webhook/payqris", async (req, res) => {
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
      const valid = verifyHmacSha256(rawBodyStr, signature, secret);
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

    if (isPaid && db) {
      await db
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

// Endpoint Webhook Telegram langsung di server.js agar selalu terbundel di Vercel
app.get("/api/telegram/webhook", (_req, res) => {
  return res.status(200).json({
    ok: true,
    service: "Telegram Bot Webhook Receiver",
    endpoint: "/api/telegram/webhook",
    handlerLoaded: typeof handleTelegramUpdate === "function",
    tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    adminIdConfigured: Boolean(process.env.TELEGRAM_ADMIN_ID),
    timestamp: new Date().toISOString(),
  });
});

app.post("/api/telegram/webhook", async (req, res) => {
  try {
    if (typeof handleTelegramUpdate !== "function") {
      return res.status(500).json({
        ok: false,
        error: "handleTelegramUpdate belum termuat",
        mountErrors: app.locals.mountErrors,
      });
    }
    await handleTelegramUpdate(req.body);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[Telegram Webhook Error]", err);
    try {
      const chatId =
        req.body?.message?.chat?.id ||
        req.body?.edited_message?.chat?.id ||
        process.env.TELEGRAM_ADMIN_ID;
      if (chatId && typeof sendTelegramMessage === "function") {
        await sendTelegramMessage(String(chatId), `⚠️ Error bot: ${err.message || err}`);
      }
    } catch (_e) {}
    return res.status(200).json({ ok: true });
  }
});

app.get("/api/config/firebase", (_req, res) => {
  res.json({
    apiKey: process.env.FIREBASE_API_KEY || "",
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || "",
    projectId: process.env.FIREBASE_PROJECT_ID || "",
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || "",
    databaseURL: process.env.FIREBASE_DATABASE_URL || "",
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || "",
    appId: process.env.FIREBASE_APP_ID || "",
  });
});

app.get("/api/stats", async (_req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Database belum siap" });
    }

    const [visitorsSnap, ordersSnap] = await Promise.all([
      db.collection("visitors").doc("global").get(),
      db.collection("orders").get(),
    ]);

    let completed = 0;
    let pending = 0;
    ordersSnap.forEach((doc) => {
      const st = doc.data().status;
      if (st === "COMPLETED" || st === "PAID") completed += 1;
      if (st === "PENDING") pending += 1;
    });

    res.json({
      ok: true,
      visitors: visitorsSnap.exists ? Number(visitorsSnap.data().count || 0) : 0,
      completed,
      pending,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/visitors/hit", async (_req, res) => {
  try {
    if (!db || !admin) {
      return res.status(503).json({ ok: false, error: "Database belum siap" });
    }

    const ref = db.collection("visitors").doc("global");
    await ref.set(
      {
        count: admin.firestore.FieldValue.increment(1),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    const snap = await ref.get();
    res.json({ ok: true, count: snap.data().count || 1 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function mountOptionalRoute(mountPath, modulePath, exportKey) {
  try {
    const mod = require(modulePath);
    const target = exportKey ? mod[exportKey] || mod : mod;
    if (target) {
      app.use(mountPath, target);
    }
  } catch (err) {
    console.error(`[Route Mount Error] ${mountPath} (${modulePath}):`, err.message || err);
    app.locals.mountErrors.push({
      mountPath,
      modulePath,
      error: err.message || String(err),
    });
  }
}

mountOptionalRoute("/api/orders", "./routes/orders", "router");
mountOptionalRoute("/api/webhook", "./routes/webhook");
mountOptionalRoute("/api/telegram", "./routes/telegram");
mountOptionalRoute("/api/admin", "./routes/admin");

app.use(express.static(path.join(__dirname, "../public")));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "LENTZX WEB ORDER",
    webhookSecretConfigured: Boolean(getWebhookSecret()),
    mountErrors: app.locals.mountErrors,
  });
});

app.use((err, _req, res, _next) => {
  console.error("[Express Global Error]", err);
  res.status(err.status || 500).json({
    success: false,
    error: err.message || "Internal Server Error",
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server LENTZX WEB ORDER berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
