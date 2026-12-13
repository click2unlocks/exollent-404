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
    limit: "8mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString("utf8");
      req.rawBodyBuffer = buf;
    },
  })
);
app.use(
  express.urlencoded({
    extended: true,
    limit: "8mb",
    verify: (req, _res, buf) => {
      if (!req.rawBodyBuffer) {
        req.rawBodyBuffer = buf;
      }
    },
  })
);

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
    } catch {}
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
    } catch (_err) {}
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

function extractMultipartFile(rawBuf, contentType) {
  const boundaryMatch = String(contentType || "").match(/boundary=([^;]+)/i);
  if (!boundaryMatch) {
    return { error: "Boundary multipart tidak valid" };
  }
  const boundaryStr = boundaryMatch[1].trim().replace(/^"|"$/g, "");
  const boundaryBuf = Buffer.from(`--${boundaryStr}`, "utf8");
  const crlfDblBuf = Buffer.from("\r\n\r\n", "utf8");
  const crlfBuf = Buffer.from("\r\n", "utf8");

  let pos = rawBuf.indexOf(boundaryBuf);
  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    const nextBoundary = rawBuf.indexOf(boundaryBuf, partStart);
    if (nextBoundary === -1) break;

    let partBuf = rawBuf.subarray(partStart, nextBoundary);
    if (partBuf.length >= 2 && partBuf.subarray(0, 2).equals(crlfBuf)) {
      partBuf = partBuf.subarray(2);
    }
    if (partBuf.length >= 2 && partBuf.subarray(partBuf.length - 2).equals(crlfBuf)) {
      partBuf = partBuf.subarray(0, partBuf.length - 2);
    }

    const headerEnd = partBuf.indexOf(crlfDblBuf);
    if (headerEnd !== -1) {
      const headersStr = partBuf.subarray(0, headerEnd).toString("utf8");
      if (headersStr.includes('name="file"')) {
        const bodyBuf = partBuf.subarray(headerEnd + 4);
        let mimeType = "application/octet-stream";
        let ext = "bin";

        const ctMatch = headersStr.match(/Content-Type:\s*([^\r\n]+)/i);
        if (ctMatch) {
          mimeType = ctMatch[1].trim();
        }

        const fnMatch = headersStr.match(/filename="([^"]+)"/i);
        if (fnMatch && fnMatch[1].includes(".")) {
          ext =
            fnMatch[1]
              .split(".")
              .pop()
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "") || "png";
        } else if (mimeType.includes("android.package-archive")) {
          ext = "apk";
        } else if (mimeType.includes("zip")) {
          ext = "zip";
        } else if (mimeType.includes("pdf")) {
          ext = "pdf";
        } else if (mimeType.includes("plain")) {
          ext = "txt";
        } else if (mimeType.includes("json")) {
          ext = "json";
        } else if (mimeType.includes("csv")) {
          ext = "csv";
        } else if (mimeType.includes("jpeg") || mimeType.includes("jpg")) {
          ext = "jpg";
        } else if (mimeType.includes("png")) {
          ext = "png";
        } else if (mimeType.includes("webp")) {
          ext = "webp";
        }

        return { buffer: bodyBuf, mimeType, ext };
      }
    }

    pos = nextBoundary;
  }

  return { error: "Field file tidak ditemukan" };
}

function getQrisExpiryMs() {
  const mins = Number(process.env.QRIS_EXPIRY_MINUTES || 15);
  const validMins = Number.isFinite(mins) && mins > 0 ? mins : 15;
  return validMins * 60 * 1000;
}

function generateUniqueCode() {
  return crypto.randomInt(10, 99);
}

async function syncExpiredOrderIfNeeded(orderRef, d) {
  const currentStatus = String(d.status || "PENDING").toUpperCase();
  if (currentStatus !== "PENDING") {
    return { ...d, status: currentStatus };
  }

  const expiresAtMs = d.expiresAt
    ? Date.parse(d.expiresAt)
    : d.createdAt
    ? Date.parse(d.createdAt) + getQrisExpiryMs()
    : 0;

  if (expiresAtMs && Date.now() > expiresAtMs) {
    const nowIso = new Date().toISOString();
    await orderRef.set(
      {
        status: "EXPIRED",
        expiredAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    return { ...d, status: "EXPIRED", expiredAt: nowIso };
  }

  return { ...d, status: currentStatus };
}

async function requestPayQrisInvoice({
  orderId,
  amount,
  uniqueCode,
  customerName,
  customerContact,
  productName,
  callbackUrl,
}) {
  const apiKey = String(process.env.PAYQRIS_API_KEY || "").trim();
  const baseUrl = String(process.env.PAYQRIS_API_URL || "https://payqris.id/api/v1")
    .trim()
    .replace(/\/+$/, "");
  const fallbackUnique = Number(uniqueCode || 0);
  const fallbackPayable = Number(amount || 0) + fallbackUnique;

  if (!apiKey) {
    return {
      qrisUrl: "",
      qrisString: "",
      gatewayRef: "",
      gatewayInvoiceId: "",
      uniqueCode: fallbackUnique,
      payAmount: fallbackPayable,
      expiresAt: "",
      gatewayError: "PAYQRIS_API_KEY belum diatur di environment variable",
    };
  }

  try {
    const resp = await fetch(`${baseUrl}/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
        "Idempotency-Key": String(orderId),
      },
      body: JSON.stringify({
        amount: Number(amount),
        unique_code: fallbackUnique,
        reference_id: String(orderId),
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        customer_name: customerName,
        customer_contact: customerContact,
        product_name: productName,
      }),
    });

    const raw = await resp.text();
    let json = {};
    try {
      json = JSON.parse(raw);
    } catch {
      return {
        qrisUrl: "",
        qrisString: "",
        gatewayRef: "",
        gatewayInvoiceId: "",
        uniqueCode: fallbackUnique,
        payAmount: fallbackPayable,
        expiresAt: "",
        gatewayError: `Respons PayQRIS bukan JSON valid (HTTP ${resp.status})`,
      };
    }

    const d = json.data && typeof json.data === "object" ? json.data : json;
    const qrisUrl = String(
      d.qris_url || d.qr_url || d.qr_image_url || d.image_url || d.payment_url || ""
    ).trim();
    const qrisString = String(
      d.qris_string || d.qr_string || d.qr_content || d.payload || ""
    ).trim();
    const gatewayInvoiceId = String(d.invoice_id || d.id || "").trim();
    const gatewayRef = String(
      d.reference_id || d.trx_id || d.transaction_id || gatewayInvoiceId || ""
    ).trim();
    const payAmount =
      Number(d.pay_amount || d.total_amount || d.amount || fallbackPayable) || fallbackPayable;
    const resolvedUnique =
      Number(d.unique_code ?? Math.max(0, payAmount - Number(amount || 0))) || 0;
    const expiresAt = String(d.expires_at || d.expired_at || "").trim();

    if (!resp.ok || json.success === false) {
      return {
        qrisUrl: "",
        qrisString: "",
        gatewayRef,
        gatewayInvoiceId,
        uniqueCode: fallbackUnique,
        payAmount: fallbackPayable,
        expiresAt: "",
        gatewayError: json.message || json.error || `PayQRIS error (HTTP ${resp.status})`,
      };
    }

    return {
      qrisUrl,
      qrisString,
      gatewayRef,
      gatewayInvoiceId,
      uniqueCode: resolvedUnique,
      payAmount,
      expiresAt,
      gatewayError: "",
    };
  } catch (err) {
    return {
      qrisUrl: "",
      qrisString: "",
      gatewayRef: "",
      gatewayInvoiceId: "",
      uniqueCode: fallbackUnique,
      payAmount: fallbackPayable,
      expiresAt: "",
      gatewayError: err.message || "Gagal menghubungi API PayQRIS",
    };
  }
}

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

app.post("/api/admin/upload", requireAdminAuth, async (req, res) => {
  try {
    const contentType = String(req.headers["content-type"] || "");
    const rawFolder = String(req.body?.folder || "").trim().toLowerCase();
    const rawKind = String(req.body?.kind || "").trim().toLowerCase();
    const folder =
      rawFolder === "deliveries" || rawKind === "delivery" ? "deliveries" : "products";

    const allowedExts = [
      "jpg",
      "jpeg",
      "png",
      "webp",
      "gif",
      "apk",
      "zip",
      "rar",
      "7z",
      "pdf",
      "txt",
      "json",
      "csv",
    ];

    let fileBuffer = null;
    let mimeType = "application/octet-stream";
    let ext = "bin";

    if (req.body && typeof req.body === "object" && typeof req.body.base64 === "string") {
      const rawBase64 = req.body.base64.replace(/^data:[^;]+;base64,/, "").trim();
      fileBuffer = Buffer.from(rawBase64, "base64");
      mimeType = String(req.body.mimeType || "application/octet-stream").trim();
      const fileName = String(req.body.fileName || "").trim();

      if (fileName.includes(".")) {
        ext = fileName.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
      } else if (mimeType.includes("android.package-archive")) {
        ext = "apk";
      } else if (mimeType.includes("zip")) {
        ext = "zip";
      } else if (mimeType.includes("pdf")) {
        ext = "pdf";
      } else if (mimeType.includes("plain")) {
        ext = "txt";
      } else if (mimeType.includes("json")) {
        ext = "json";
      } else if (mimeType.includes("csv")) {
        ext = "csv";
      } else if (mimeType.includes("jpeg") || mimeType.includes("jpg")) {
        ext = "jpg";
      } else if (mimeType.includes("webp")) {
        ext = "webp";
      } else if (mimeType.includes("png")) {
        ext = "png";
      }
    } else if (contentType.includes("multipart/form-data")) {
      const rawBuf = req.rawBodyBuffer;
      if (!rawBuf || !Buffer.isBuffer(rawBuf) || rawBuf.length === 0) {
        return res.status(400).json({ ok: false, error: "File upload kosong" });
      }
      const parsed = extractMultipartFile(rawBuf, contentType);
      if (parsed.error) {
        return res.status(400).json({ ok: false, error: parsed.error });
      }
      fileBuffer = parsed.buffer;
      mimeType = parsed.mimeType;
      ext = parsed.ext;
    } else {
      return res.status(400).json({ ok: false, error: "Format upload tidak didukung" });
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return res.status(400).json({ ok: false, error: "Data file kosong" });
    }

    if (fileBuffer.length > 4 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: "Ukuran file maksimal 4MB" });
    }

    if (!allowedExts.includes(ext)) {
      return res.status(400).json({
        ok: false,
        error: `Ekstensi .${ext} tidak diizinkan`,
      });
    }

    if (ext === "apk" && mimeType === "application/octet-stream") {
      mimeType = "application/vnd.android.package-archive";
    }

    if (admin && typeof admin.storage === "function" && process.env.FIREBASE_STORAGE_BUCKET) {
      try {
        const bucketObj = admin.storage().bucket(process.env.FIREBASE_STORAGE_BUCKET);
        const filePath = `${folder}/${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
        const fileRef = bucketObj.file(filePath);
        await fileRef.save(fileBuffer, {
          metadata: { contentType: mimeType },
          public: true,
        });
        const publicUrl = `https://storage.googleapis.com/${bucketObj.name}/${filePath}`;
        return res.status(200).json({
          ok: true,
          url: publicUrl,
          folder,
          kind: folder === "deliveries" ? "delivery" : "thumbnail",
        });
      } catch (_storageErr) {}
    }

    const dataUrl = `data:${mimeType};base64,${fileBuffer.toString("base64")}`;
    return res.status(200).json({
      ok: true,
      url: dataUrl,
      folder,
      kind: folder === "deliveries" ? "delivery" : "thumbnail",
    });
  } catch (err) {
    console.error("[Admin Upload Error]", err);
    return res.status(500).json({ ok: false, error: err.message || "Gagal memproses upload" });
  }
});

app.get("/api/products", async (_req, res) => {
  try {
    if (!db) {
      return res.status(200).json({ ok: true, products: [] });
    }
    const snap = await db.collection("products").get();
    const products = [];
    snap.forEach((doc) => {
      const data = doc.data() || {};
      if (data.active !== false) {
        products.push({
          id: doc.id,
          name: data.name || "",
          price: Number(data.price || 0),
          category: data.category || "Digital",
          stock: Number(data.stock || 0),
          description: data.description || "",
          imageUrl: data.imageUrl || "",
          active: true,
        });
      }
    });
    return res.status(200).json({ ok: true, products });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/products/:id", async (req, res) => {
  try {
    if (!db) {
      return res.status(404).json({ ok: false, error: "Produk tidak ditemukan" });
    }
    const id = String(req.params.id || "").trim();
    const snap = await db.collection("products").doc(id).get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: "Produk tidak ditemukan" });
    }
    const data = snap.data() || {};
    return res.status(200).json({
      ok: true,
      product: {
        id: snap.id,
        name: data.name || "",
        price: Number(data.price || 0),
        category: data.category || "Digital",
        stock: Number(data.stock || 0),
        description: data.description || "",
        imageUrl: data.imageUrl || "",
        active: data.active !== false,
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/orders/create", async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Database belum siap" });
    }

    const productId = String(req.body?.productId || "").trim();
    const userId = String(req.body?.userId || "guest").trim();
    const customerName = String(req.body?.customerName || "").trim();
    const customerContact = String(req.body?.customerContact || "").trim();
    const customerNote = String(req.body?.customerNote || "").trim();

    if (!productId || !customerName || !customerContact) {
      return res.status(400).json({
        ok: false,
        error: "Nama pembeli dan kontak wajib diisi",
      });
    }

    const prodSnap = await db.collection("products").doc(productId).get();
    if (!prodSnap.exists) {
      return res.status(404).json({ ok: false, error: "Produk tidak ditemukan" });
    }

    const prod = prodSnap.data() || {};
    const amount = Number(prod.price || 0);
    const uniqueCode = generateUniqueCode();
    const fallbackPayable = amount + uniqueCode;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const defaultExpiresAtIso = new Date(nowMs + getQrisExpiryMs()).toISOString();
    const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "";
    const callbackUrl = host ? `${proto}://${host}/api/webhook/payqris` : "";

    const orderRef = await db.collection("orders").add({
      productId,
      productName: prod.name || "Produk Digital",
      userId,
      customerName,
      customerContact,
      customerNote,
      amount,
      uniqueCode,
      payableAmount: fallbackPayable,
      status: "PENDING",
      qrisUrl: "",
      qrisString: "",
      gatewayRef: "",
      gatewayInvoiceId: "",
      gatewayError: "",
      expiresAt: defaultExpiresAtIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const qrData = await requestPayQrisInvoice({
      orderId: orderRef.id,
      amount,
      uniqueCode,
      customerName,
      customerContact,
      productName: prod.name || "Produk Digital",
      callbackUrl,
    });

    const finalPayable = Number(qrData.payAmount || fallbackPayable) || fallbackPayable;
    const finalUnique = Number(qrData.uniqueCode ?? uniqueCode) || 0;
    const finalExpiresAt = qrData.expiresAt || defaultExpiresAtIso;

    await orderRef.set(
      {
        uniqueCode: finalUnique,
        payableAmount: finalPayable,
        qrisUrl: qrData.qrisUrl,
        qrisString: qrData.qrisString,
        gatewayRef: qrData.gatewayRef,
        gatewayInvoiceId: qrData.gatewayInvoiceId,
        gatewayError: qrData.gatewayError,
        expiresAt: finalExpiresAt,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    const orderObj = {
      id: orderRef.id,
      productId,
      productName: prod.name || "Produk Digital",
      customerName,
      customerContact,
      customerNote,
      amount,
      uniqueCode: finalUnique,
      payableAmount: finalPayable,
      status: "PENDING",
      qrisUrl: qrData.qrisUrl,
      qrisString: qrData.qrisString,
      gatewayRef: qrData.gatewayRef || orderRef.id,
      gatewayInvoiceId: qrData.gatewayInvoiceId || orderRef.id,
      gatewayError: qrData.gatewayError,
      expiresAt: finalExpiresAt,
      deliveryResult: "",
    };

    return res.status(200).json({ ok: true, order: orderObj });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/orders", async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Database belum siap" });
    }

    const productId = String(req.body?.productId || "").trim();
    const customerName = String(req.body?.customerName || "").trim();
    const customerContact = String(req.body?.customerContact || "").trim();
    const qty = Math.max(1, Number(req.body?.qty || 1));

    if (!productId || !customerName || !customerContact) {
      return res.status(400).json({
        ok: false,
        error: "Produk, nama pembeli, dan kontak wajib diisi",
      });
    }

    const prodSnap = await db.collection("products").doc(productId).get();
    if (!prodSnap.exists) {
      return res.status(404).json({ ok: false, error: "Produk tidak ditemukan" });
    }

    const prod = prodSnap.data() || {};
    const unitPrice = Number(prod.price || 0);
    const amount = unitPrice * qty;
    const uniqueCode = generateUniqueCode();
    const fallbackPayable = amount + uniqueCode;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const defaultExpiresAtIso = new Date(nowMs + getQrisExpiryMs()).toISOString();
    const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "";
    const callbackUrl = host ? `${proto}://${host}/api/webhook/payqris` : "";

    const orderRef = await db.collection("orders").add({
      productId,
      productName: prod.name || "Produk Digital",
      unitPrice,
      qty,
      amount,
      uniqueCode,
      payableAmount: fallbackPayable,
      customerName,
      customerContact,
      status: "PENDING",
      qrisUrl: "",
      qrisString: "",
      gatewayRef: "",
      gatewayInvoiceId: "",
      gatewayError: "",
      expiresAt: defaultExpiresAtIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const qrData = await requestPayQrisInvoice({
      orderId: orderRef.id,
      amount,
      uniqueCode,
      customerName,
      customerContact,
      productName: prod.name || "Produk Digital",
      callbackUrl,
    });

    const finalPayable = Number(qrData.payAmount || fallbackPayable) || fallbackPayable;
    const finalUnique = Number(qrData.uniqueCode ?? uniqueCode) || 0;
    const finalExpiresAt = qrData.expiresAt || defaultExpiresAtIso;

    await orderRef.set(
      {
        uniqueCode: finalUnique,
        payableAmount: finalPayable,
        qrisUrl: qrData.qrisUrl,
        qrisString: qrData.qrisString,
        gatewayRef: qrData.gatewayRef,
        gatewayInvoiceId: qrData.gatewayInvoiceId,
        gatewayError: qrData.gatewayError,
        expiresAt: finalExpiresAt,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return res.status(200).json({
      ok: true,
      orderId: orderRef.id,
      order: {
        id: orderRef.id,
        productId,
        productName: prod.name || "Produk Digital",
        qty,
        amount,
        uniqueCode: finalUnique,
        payableAmount: finalPayable,
        customerName,
        customerContact,
        status: "PENDING",
        qrisUrl: qrData.qrisUrl,
        qrisString: qrData.qrisString,
        gatewayRef: qrData.gatewayRef || orderRef.id,
        gatewayInvoiceId: qrData.gatewayInvoiceId || orderRef.id,
        gatewayError: qrData.gatewayError,
        expiresAt: finalExpiresAt,
        deliveryResult: "",
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/orders/:id/verify", async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Database belum siap" });
    }
    const id = String(req.params.id || "").trim();
    const orderRef = db.collection("orders").doc(id);
    const snap = await orderRef.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: "Invoice tidak ditemukan" });
    }
    const d = await syncExpiredOrderIfNeeded(orderRef, snap.data() || {});
    return res.status(200).json({
      ok: true,
      orderId: snap.id,
      status: d.status || "PENDING",
      expiresAt: d.expiresAt || "",
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/orders/:id/cancel", async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Database belum siap" });
    }
    const id = String(req.params.id || "").trim();
    if (!id) {
      return res.status(400).json({ ok: false, error: "ID invoice wajib diisi" });
    }

    const orderRef = db.collection("orders").doc(id);
    const snap = await orderRef.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: "Invoice tidak ditemukan" });
    }

    const d = await syncExpiredOrderIfNeeded(orderRef, snap.data() || {});
    const currentStatus = String(d.status || "PENDING").toUpperCase();
    const isAlreadyDone = ["PAID", "SUCCESS", "SETTLED", "COMPLETED", "LUNAS"].includes(
      currentStatus
    );

    if (isAlreadyDone) {
      return res.status(400).json({
        ok: false,
        error: "Pesanan yang sudah dibayar tidak dapat dibatalkan",
      });
    }

    await orderRef.set(
      {
        status: "CANCELLED",
        cancelledAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return res.status(200).json({
      ok: true,
      orderId: snap.id,
      status: "CANCELLED",
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/orders/:id", async (req, res) => {
  try {
    if (!db) {
      return res.status(404).json({ ok: false, error: "Transaksi tidak ditemukan" });
    }
    const id = String(req.params.id || "").trim();
    const orderRef = db.collection("orders").doc(id);
    const snap = await orderRef.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: "Transaksi tidak ditemukan" });
    }
    const d = await syncExpiredOrderIfNeeded(orderRef, snap.data() || {});
    const isPaid = ["PAID", "SUCCESS", "SETTLED", "COMPLETED", "LUNAS"].includes(
      String(d.status || "").toUpperCase()
    );

    let deliveryResult = d.deliveryResult || "";
    if (isPaid && !deliveryResult && d.productId) {
      const pSnap = await db.collection("products").doc(String(d.productId)).get();
      if (pSnap.exists) {
        deliveryResult = pSnap.data()?.deliveryContent || "";
      }
    }

    return res.status(200).json({
      ok: true,
      order: {
        id: snap.id,
        productId: d.productId || "",
        productName: d.productName || "Produk Digital",
        qty: Number(d.qty || 1),
        amount: Number(d.amount || 0),
        uniqueCode: Number(d.uniqueCode || 0),
        payableAmount: Number(d.payableAmount ?? d.amount ?? 0),
        customerName: d.customerName || "",
        customerContact: d.customerContact || "",
        status: d.status || "PENDING",
        qrisUrl: d.qrisUrl || "",
        qrisString: d.qrisString || "",
        gatewayRef: d.gatewayRef || snap.id,
        gatewayInvoiceId: d.gatewayInvoiceId || snap.id,
        gatewayError: d.gatewayError || "",
        expiresAt: d.expiresAt || "",
        deliveryResult: isPaid ? deliveryResult : "",
        createdAt: d.createdAt || "",
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/admin/products", requireAdminAuth, async (_req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Firebase Admin / Firestore belum siap" });
    }
    const snap = await db.collection("products").get();
    const products = [];
    snap.forEach((doc) => {
      products.push({ id: doc.id, ...doc.data() });
    });
    return res.status(200).json({ ok: true, products });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post("/api/admin/products", requireAdminAuth, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Firebase Admin / Firestore belum siap" });
    }

    const name = String(req.body?.name || "").trim();
    const price = Number(req.body?.price || 0);
    const category = String(req.body?.category || "").trim() || "Digital";
    const stock = Number(req.body?.stock ?? 0);
    const description = String(req.body?.description || "").trim();
    const deliveryContent = String(req.body?.deliveryContent || "").trim();
    const imageUrl = String(req.body?.imageUrl || "").trim();

    if (!name) {
      return res.status(400).json({ ok: false, error: "Nama produk wajib diisi" });
    }

    const nowIso = new Date().toISOString();
    const docRef = await db.collection("products").add({
      name,
      price,
      category,
      stock,
      description,
      deliveryContent,
      imageUrl,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: req.adminSession?.email || "admin",
    });

    return res.status(200).json({
      ok: true,
      id: docRef.id,
      product: { id: docRef.id, name, price, category, stock, imageUrl, active: true },
    });
  } catch (err) {
    console.error("[Admin Add Product Error]", err);
    return res.status(500).json({ ok: false, error: err.message || "Gagal menyimpan produk" });
  }
});

app.patch("/api/admin/products/:id", requireAdminAuth, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Firebase Admin / Firestore belum siap" });
    }
    const { id } = req.params;
    const { active } = req.body || {};
    await db.collection("products").doc(id).update({
      active: Boolean(active),
      updatedAt: new Date().toISOString(),
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete("/api/admin/products/:id", requireAdminAuth, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Firebase Admin / Firestore belum siap" });
    }
    const { id } = req.params;
    await db.collection("products").doc(id).delete();
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/admin/settings", requireAdminAuth, async (_req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Firebase Admin / Firestore belum siap" });
    }
    const snap = await db.collection("settings").doc("store").get();
    return res.status(200).json({
      ok: true,
      settings: snap.exists ? snap.data() || {} : {},
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "Gagal memuat pengaturan" });
  }
});

app.post("/api/admin/settings", requireAdminAuth, async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ ok: false, error: "Firebase Admin / Firestore belum siap" });
    }

    const storeName = String(req.body?.storeName || "").trim();
    const logoUrl = String(req.body?.logoUrl || "").trim();
    const storeTagline = String(req.body?.storeTagline || "").trim();
    const adminContact = String(req.body?.adminContact || "").trim();

    await db.collection("settings").doc("store").set(
      {
        storeName,
        logoUrl,
        storeTagline,
        adminContact,
        updatedAt: new Date().toISOString(),
        updatedBy: req.adminSession?.email || "admin",
      },
      { merge: true }
    );

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[Admin Save Settings Error]", err);
    return res.status(500).json({ ok: false, error: err.message || "Gagal menyimpan pengaturan" });
  }
});

app.get("/api/store-settings", async (_req, res) => {
  try {
    if (!db) {
      return res.status(200).json({
        ok: true,
        settings: {
          storeName: "LENTZX WEB ORDER",
          storeTagline: "AUTO DIGITAL STORE",
          logoUrl: "",
          adminContact: "",
        },
      });
    }
    const snap = await db.collection("settings").doc("store").get();
    const d = snap.exists ? snap.data() || {} : {};
    return res.status(200).json({
      ok: true,
      settings: {
        storeName: d.storeName || "LENTZX WEB ORDER",
        storeTagline: d.storeTagline || "AUTO DIGITAL STORE",
        logoUrl: d.logoUrl || "",
        adminContact: d.adminContact || "",
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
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
