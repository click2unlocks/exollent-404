import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';

let cachedContext = null;

export async function initFirebaseClient() {
  if (cachedContext) return cachedContext;

  const res = await fetch('/api/config/firebase');
  const config = await res.json();
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);

  cachedContext = {
    app,
    auth,
    db,
    fs: {
      collection,
      doc,
      getDoc,
      getDocs,
      setDoc,
      addDoc,
      updateDoc,
      deleteDoc,
      query,
      where,
      orderBy,
      onSnapshot,
      serverTimestamp,
    },
    authFns: {
      signInAnonymously,
      onAuthStateChanged,
      signInWithEmailAndPassword,
      signOut,
    },
  };

  return cachedContext;
}

export async function ensureUserSession() {
  const ctx = await initFirebaseClient();
  return new Promise((resolve) => {
    ctx.authFns.onAuthStateChanged(ctx.auth, async (user) => {
      if (user) {
        resolve(user);
      } else {
        try {
          const cred = await ctx.authFns.signInAnonymously(ctx.auth);
          resolve(cred.user);
        } catch (_e) {
          resolve(null);
        }
      }
    });
  });
}

export function formatRupiah(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}
