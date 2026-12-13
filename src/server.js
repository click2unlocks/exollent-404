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

function getAdminSessionSecret() {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.PAYQRIS_WEBHOOK_SECRET ||
    process.env.TELEGRAM_BOT_TOKEN ||
    "lentzx-admin-secret"
  );
}

function signAdminToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getAdminSessionSecret())
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

function verifyAdminToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getAdminSessionSecret())
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const data = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!data.exp || Date.now() > Number(data.exp)) return null;
    return data;
  } catch {
    return null;
  }
}

async function requireAdminAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const token = bearerToken || String(req.headers["x-admin-token"] || "").trim();

  if (!token) {
    return res.status(401).json({
      ok: false,
      error: "Sesi admin tidak ditemukan",
    });
  }

  const hmacSession = verifyAdminToken(token);
  if (hmacSession) {
    req.adminSession = hmacSession;
    return next();
  }

  if (admin && typeof admin.auth === "function") {
    try {
      const decoded = await admin.auth().verifyIdToken(token);
      const email = String(decoded.email || "").trim().toLowerCase();
      const configuredEmail = String(process.env.ADMIN_EMAIL || "")
        .trim()
        .toLowerCase();

      let isAdmin = Boolean(decoded.admin === true || decoded.role === "admin");

      if (!isAdmin && configuredEmail && email === configuredEmail) {
        isAdmin = true;
      }

      if (!isAdmin && db) {
        const uidSnap = await db.collection("users").doc(decoded.uid).get();
        if (uidSnap.exists && uidSnap.data()?.role === "admin") {
          isAdmin = true;
        }
      }

      if (!isAdmin && db && email) {
        const emailSnap = await db.collection("admins").doc(email).get();
        if (emailSnap.exists && emailSnap.data()?.active !== false) {
          isAdmin = true;
        }
      }

      if (!isAdmin) {
        return res.status(403).json({
          ok: false,
          error: "Akun ini tidak memiliki hak akses admin",
        });
      }

      req.adminSession = {
        role: "admin",
        uid: decoded.uid,
        email: email || "admin@lentzxshop",
      };
      return next();
    } catch (_err) {
      // Lanjut ke penolakan di bawah jika bukan ID token valid
    }
  }

  return res.status(401).json({
    ok: false,
    error: "Sesi admin tidak valid atau sudah kedaluwarsa",
  });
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

// Endpoint Admin Login & Session
app.post("/api/admin/login", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const telegramId = String(req.body?.telegramId || "").trim();

    const configuredPassword = String(process.env.ADMIN_PASSWORD || "");
    const configuredEmail = String(process.env.ADMIN_EMAIL || "")
      .trim()
      .toLowerCase();
    const configuredAdminTgId = String(process.env.TELEGRAM_ADMIN_ID || "").trim();

    let authorized = false;

    if (configuredPassword && password && password === configuredPassword) {
      if (!configuredEmail || !email || email === configuredEmail) {
        authorized = true;
      }
    }

    if (!authorized && telegramId && configuredAdminTgId && telegramId === configuredAdminTgId) {
      if (!configuredPassword || password === configuredPassword) {
        authorized = true;
      }
    }

    if (!authorized && db && email) {
      const adminSnap = await db.collection("admins").doc(email).get();
      if (adminSnap.exists) {
        const docData = adminSnap.data() || {};
        if (docData.active !== false && (!docData.password || docData.password === password)) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return res.status(401).json({
        ok: false,
        error: "Email, password, atau kredensial admin tidak sesuai",
      });
    }

    const token = signAdminToken({
      role: "admin",
      email: email || configuredEmail || "admin@lentzxshop",
      telegramId: telegramId || configuredAdminTgId || "",
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });

    return res.status(200).json({
      ok: true,
      token,
      admin: {
        email: email || configuredEmail || "admin@lentzxshop",
        telegramId: telegramId || configuredAdminTgId || "",
      },
    });
  } catch (err) {
    console.error("[Admin Login Error]", err);
    return res.status(500).json({
      ok: false,
      error: err.message || "Gagal memproses login admin",
    });
  }
});

app.get("/api/admin/session", requireAdminAuth, (req, res) => {
  return res.status(200).json({
    ok: true,
    admin: req.adminSession,
  });
});

app.get("/api/admin/summary", requireAdminAuth, async (_req, res) => {
  try {
    if (!db) {
      return res.status(503).json({
        ok: false,
        error: "Firebase Admin / Firestore belum siap",
      });
    }

    const [visitorsSnap, productsSnap, ordersSnap] = await Promise.all([
      db.collection("visitors").doc("global").get(),
      db.collection("products").get(),
      db.collection("orders").get(),
    ]);

    let pendingOrders = 0;
    let completedOrders = 0;
    let totalRevenue = 0;

    ordersSnap.forEach((doc) => {
      const data = doc.data() || {};
      const st = String(data.status || "").toUpperCase();
      if (st === "PENDING" || st === "UNPAID" || st === "WAITING_PAYMENT") {
        pendingOrders += 1;
      }
      if (st === "COMPLETED" || st === "PAID" || st === "SETTLED" || st === "LUNAS") {
        completedOrders += 1;
        totalRevenue += Number(data.amount ?? data.paidAmount ?? data.price ?? 0) || 0;
      }
    });

    return res.status(200).json({
      ok: true,
      summary: {
        totalVisitors: visitorsSnap.exists ? Number(visitorsSnap.data()?.count || 0) : 0,
        totalProducts: productsSnap.size,
        totalTransactions: ordersSnap.size,
        pendingOrders,
        completedOrders,
        totalRevenue,
      },
    });
  } catch (err) {
    console.error("[Admin Summary Error]", err);
    return res.status(500).json({
      ok: false,
      error: err.message || "Gagal memuat ringkasan admin",
    });
  }
});

app.get("/api/admin/orders", requireAdminAuth, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({
        ok: false,
        error: "Firebase Admin / Firestore belum siap",
      });
    }
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const snap = await db.collection("orders").limit(limit).get();
    const orders = [];
    snap.forEach((doc) => {
      orders.push({ id: doc.id, ...doc.data() });
    });
    return res.status(200).json({ ok: true, orders });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

async function handleUpdateOrderStatus(req, res) {
  try {
    if (!db) {
      return res.status(503).json({
        ok: false,
        error: "Firebase Admin / Firestore belum siap",
      });
    }
    const orderId = String(req.params.id || "").trim();
    const nextStatus = String(req.body?.status || "").trim().toUpperCase();
    const deliveryResult =
      req.body?.deliveryResult !== undefined ? String(req.body.deliveryResult) : undefined;

    if (!orderId || !nextStatus) {
      return res.status(400).json({
        ok: false,
        error: "orderId dan status wajib diisi",
      });
    }

    const updatePayload = {
      status: nextStatus,
      updatedAt: new Date().toISOString(),
      updatedBy: req.adminSession?.email || "admin",
    };
    if (deliveryResult !== undefined) {
      updatePayload.deliveryResult = deliveryResult;
    }

    await db.collection("orders").doc(orderId).set(updatePayload, { merge: true });

    return res.status(200).json({
      ok: true,
      orderId,
      status: nextStatus,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}

app.patch("/api/admin/orders/:id/status", requireAdminAuth, handleUpdateOrderStatus);
app.post("/api/admin/orders/:id/status", requireAdminAuth, handleUpdateOrderStatus);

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
