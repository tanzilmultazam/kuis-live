// Adapter basis data. Dua mode:
//  - Firebase Realtime Database (mode normal)
//  - Demo lokal (?demo=1): semua tab di satu browser saling terhubung, tanpa internet/akun.
import { firebaseConfig, appCheckSiteKey, appCheckHosts } from "./config.js?v=7";

export const TS = { ".sv": "timestamp" };
const isDemo = new URLSearchParams(location.search).has("demo") ||
  String(firebaseConfig.apiKey || "").startsWith("ISI_");

export const mode = isDemo ? "demo" : "firebase";

function split(p) { return p.split("/").filter(Boolean); }

/* ---------------- Mode demo (localStorage + BroadcastChannel) ---------------- */
// Tab dosen (owner) memegang data dan berperan sebagai "server"; tab lain mengirim operasi tulis ke sana.
async function makeDemo(owner) {
  const ch = new BroadcastChannel("kuislive_demo");
  const listeners = new Set();
  let uid = sessionStorage.getItem("kuislive_uid");
  if (!uid) { uid = "u" + Math.random().toString(36).slice(2, 10); sessionStorage.setItem("kuislive_uid", uid); }
  let tree = owner ? JSON.parse(sessionStorage.getItem("kuislive_demo_tree") || "{}") : {}; // tab dosen = "server", bertahan saat refresh
  const load = () => tree;
  const applyOps = (ops) => { for (const [p, v] of ops) setAt(tree, p, resolveTS(v)); sessionStorage.setItem("kuislive_demo_tree", JSON.stringify(tree)); ch.postMessage({ t: "tree", tree }); fire(); };
  const write = (ops) => { if (owner) applyOps(ops); else { ch.postMessage({ t: "w", ops }); for (const [p, v] of ops) setAt(tree, p, resolveTS(v)); fire(); } }; // seperti Firebase: tulisan sendiri langsung terlihat
  const resolveTS = (v) => {
    if (v && typeof v === "object") {
      if (v[".sv"] === "timestamp") return Date.now();
      if (Array.isArray(v)) return v.map(resolveTS);
      const o = {}; for (const k in v) o[k] = resolveTS(v[k]); return o;
    }
    return v;
  };
  const getAt = (t, p) => split(p).reduce((n, k) => (n == null ? null : n[k] ?? null), t);
  const setAt = (t, p, v) => {
    const ks = split(p); let n = t;
    for (let i = 0; i < ks.length - 1; i++) { if (typeof n[ks[i]] !== "object" || n[ks[i]] === null) n[ks[i]] = {}; n = n[ks[i]]; }
    if (v === null || v === undefined) delete n[ks[ks.length - 1]]; else n[ks[ks.length - 1]] = v;
  };
  function fire() { const t = load(); listeners.forEach((l) => l.cb(getAt(t, l.path))); }
  let synced = owner, onSync = null;
  ch.onmessage = ({ data: m }) => {
    if (owner && m.t === "w") applyOps(m.ops);
    else if (owner && m.t === "sync") ch.postMessage({ t: "tree", tree });
    else if (!owner && m.t === "tree") { tree = m.tree; synced = true; if (onSync) onSync(); fire(); }
  };
  if (!owner) {
    ch.postMessage({ t: "sync" });
    await new Promise((r) => { onSync = r; setTimeout(r, 1500); });
  }
  const settle = () => new Promise((r) => setTimeout(r, owner ? 0 : 150));

  let google = owner && localStorage.getItem("kuislive_demo_google") === "1";
  return {
    uid: () => uid,
    user: () => ({ uid, email: google ? "dosen@demo.lokal" : null, google }),
    async signInGoogle() { google = true; localStorage.setItem("kuislive_demo_google", "1"); },
    async signOut() { google = false; localStorage.removeItem("kuislive_demo_google"); },
    async set(p, v) { write([[p, v]]); await settle(); },
    async update(p, obj) { write(Object.keys(obj).map((k) => [p + "/" + k, obj[k]])); await settle(); },
    async get(p) { return getAt(load(), p); },
    on(p, cb) { const l = { path: p, cb }; listeners.add(l); cb(getAt(load(), p)); return () => listeners.delete(l); },
    async keysBefore(p, child, before) { const o = getAt(load(), p) || {}; return Object.keys(o).filter((k) => o[k] && typeof o[k][child] === "number" && o[k][child] < before); },
    serverOffset: () => 0,
    onConn: (cb) => cb(true), ping: async () => {}, reconnect() {},
  };
}

/* ---------------- Mode Firebase ---------------- */
async function makeFirebase() {
  const V = "10.12.2";
  const appM = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const authM = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const dbM = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
  const app = appM.initializeApp(firebaseConfig);
  // App Check: hanya di domain yang terdaftar pada kunci reCAPTCHA. Kegagalan tidak menghentikan aplikasi
  // (selama belum diwajibkan, permintaan tanpa token tetap dilayani).
  if (appCheckSiteKey && appCheckHosts.includes(location.hostname)) {
    try {
      const acM = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app-check.js`);
      acM.initializeAppCheck(app, { provider: new acM.ReCaptchaEnterpriseProvider(appCheckSiteKey), isTokenAutoRefreshEnabled: true });
    } catch (e) { console.warn("App Check tidak aktif:", e); }
  }
  const auth = authM.getAuth(app);
  // Pakai sesi login yang tersimpan (mis. Google dosen); bila tidak ada, masuk anonim.
  await new Promise((r) => { const un = authM.onAuthStateChanged(auth, () => { un(); r(); }); });
  if (!auth.currentUser) await authM.signInAnonymously(auth);
  const db = dbM.getDatabase(app);
  let offset = 0;
  dbM.onValue(dbM.ref(db, ".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });
  const conv = (v) => (v && typeof v === "object" && v[".sv"] === "timestamp") ? dbM.serverTimestamp()
    : Array.isArray(v) ? v.map(conv)
    : (v && typeof v === "object") ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, conv(x)])) : v;
  return {
    uid: () => auth.currentUser.uid,
    user: () => {
      const u = auth.currentUser;
      return { uid: u.uid, email: u.email, google: !u.isAnonymous };
    },
    async signInGoogle() {
      const provider = new authM.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await authM.signInWithPopup(auth, provider);
    },
    async signOut() { await authM.signOut(auth); await authM.signInAnonymously(auth); },
    set: (p, v) => dbM.set(dbM.ref(db, p), conv(v)),
    update: (p, obj) => dbM.update(dbM.ref(db, p), conv(obj)),
    get: async (p) => (await dbM.get(dbM.ref(db, p))).val(),
    on: (p, cb) => dbM.onValue(dbM.ref(db, p), (s) => cb(s.val())),
    // kunci anak yang nilai `child`-nya < before (butuh .indexOn di rules), dipakai untuk membersihkan sesi lama
    keysBefore: async (p, child, before) => Object.keys((await dbM.get(dbM.query(dbM.ref(db, p), dbM.orderByChild(child), dbM.startAt(1), dbM.endAt(before)))).val() || {}),
    serverOffset: () => offset,
    onConn: (cb) => dbM.onValue(dbM.ref(db, ".info/connected"), (s) => cb(s.val() === true)),
    ping: (p) => dbM.get(dbM.ref(db, p)), // p tidak boleh sedang didengarkan (kalau ya, SDK menjawab dari memori)
    reconnect() { dbM.goOffline(db); dbM.goOnline(db); }, // tulisan yang belum sampai dikirim ulang oleh SDK
  };
}

export async function connect({ owner = false } = {}) { return isDemo ? makeDemo(owner) : makeFirebase(); }
