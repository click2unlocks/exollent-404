"use strict";

const admin = require("firebase-admin");

if (!admin.apps.length) {
  const projectId = String(process.env.FIREBASE_ADMIN_PROJECT_ID || "").trim();
  const clientEmail = String(process.env.FIREBASE_ADMIN_CLIENT_EMAIL || "").trim();
  const rawKey = String(process.env.FIREBASE_ADMIN_PRIVATE_KEY || "");
  const privateKey = rawKey
    ? rawKey.replace(/^["']|["']$/g, "").replace(/\\n/g, "\n")
    : "";

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      `Firebase Admin env belum lengkap: projectId=${Boolean(projectId)}, clientEmail=${Boolean(clientEmail)}, privateKey=${Boolean(privateKey)}`
    );
  }

  admin.initializeApp({
    credential: admin.credential.cert({
      projectId,
      clientEmail,
      privateKey,
    }),
    databaseURL: process.env.FIREBASE_DATABASE_URL,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  });
}

const db = admin.firestore();
const rtdb = process.env.FIREBASE_DATABASE_URL ? admin.database() : null;
const auth = admin.auth();
const bucket = process.env.FIREBASE_STORAGE_BUCKET ? admin.storage().bucket() : null;

module.exports = { admin, db, rtdb, auth, bucket };
