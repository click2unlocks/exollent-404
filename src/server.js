"use strict";

require("dotenv").config();

const path = require("path");
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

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

// Helper kompatibilitas gaya handler serverless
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
      // Biarkan string mentah bila bukan JSON
    }
  }
  next();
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
    const target = exportKey ? mod[exportKey] : mod;
    if (target) {
      app.use(mountPath, target);
    }
  } catch (err) {
    console.error(`[Route Mount Error] ${mountPath} (${modulePath}):`, err.message || err);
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
    webhookSecretConfigured: Boolean(
      process.env.PAYQRIS_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET
    ),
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
    console.log("===============================================");
    console.log("  LENTZX WEB ORDER & PayQRIS Webhook Server");
    console.log(`  Port: http://localhost:${PORT}`);
    console.log(`  Endpoint Webhook: http://localhost:${PORT}/api/webhook/payqris`);
    console.log(
      `  WEBHOOK_SECRET: ${
        process.env.PAYQRIS_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET
          ? "Terpasang (OK)"
          : "BELUM DIATUR (!)"
      }`
    );
    console.log("===============================================");
  });
}

module.exports = app;
