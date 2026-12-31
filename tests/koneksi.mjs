// Uji layar HP dengan SDK Firebase asli + rules asli (emulator), termasuk koneksi yang macet diam-diam.
// Mode demo tidak punya jaringan dan rules, jadi kasus ini tidak terlihat di e2e.mjs.
//   npm i --prefix /tmp/fb firebase@10.12.2 ; FIREBASE_DIR=/tmp/fb/node_modules/firebase node tests/koneksi.mjs
// Butuh Java + berkas emulator (lihat README.md). Semua data fiktif.
import { createServer } from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let chromium;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { ({ chromium } = await import("playwright")); }
const FB = process.env.FIREBASE_DIR || "/tmp/fb/node_modules/firebase";
const JAR = process.env.EMULATOR_JAR || homedir() + "/.cache/firebase/emulators/firebase-database-emulator-v4.11.2.jar";
for (const f of [FB + "/firebase-database.js", JAR]) if (!existsSync(f)) { console.error("Tidak ada: " + f + "\nLihat tests/README.md."); process.exit(1); }

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const web = createServer((q, r) => { try { const p = new URL(q.url, "http://x").pathname; const b = readFileSync(join(ROOT, p)); r.writeHead(200, { "content-type": TYPES[extname(p)] || "text/plain" }); r.end(b); } catch { r.writeHead(404); r.end(); } });
await new Promise((r) => web.listen(0, r));
const B = `http://localhost:${web.address().port}/`;
const PORT = 9000 + Math.floor(Math.random() * 900), NS = "kuis-live-umsida-default-rtdb", U = `http://127.0.0.1:${PORT}`;
const emu = spawn("java", ["-jar", JAR, "--host", "127.0.0.1", "--port", String(PORT)], { stdio: "ignore" });
process.on("exit", () => emu.kill());
for (let i = 0; i < 100; i++) { try { await fetch(U + "/.json?ns=" + NS); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
// perantara TCP: macet = koneksi yang sudah ada membisu tanpa pernah ditutup (seperti HP pindah sinyal); koneksi baru tetap bisa
const socks = new Set();
const proxy = net.createServer((c) => {
  const s = net.connect(PORT, "127.0.0.1"), o = { dead: false }; socks.add(o);
  c.on("data", (d) => o.dead || s.write(d)); s.on("data", (d) => o.dead || c.write(d));
  c.on("close", () => { socks.delete(o); s.destroy(); }); s.on("close", () => o.dead || c.destroy()); c.on("error", () => {}); s.on("error", () => {});
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const hang = () => socks.forEach((o) => (o.dead = true));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), sec = Math.floor(Date.now() / 1000);
const dosenTok = `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: "dosen", user_id: "dosen", aud: NS, iss: "https://securetoken.google.com/" + NS, iat: sec, exp: sec + 3600, auth_time: sec, email: "EMAIL_DOSEN_1", email_verified: true, firebase: { sign_in_provider: "google.com" } })}.`;
async function rest(method, path, body, admin) {
  const r = await fetch(`${U}/${path}.json?ns=${NS}${admin ? "" : "&auth=" + dosenTok}`, { method, headers: admin ? { Authorization: "Bearer owner" } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const v = await r.json(); if (!r.ok) throw new Error(method + " " + path + " " + JSON.stringify(v)); return v;
}
await rest("PUT", ".settings/rules", JSON.parse(readFileSync(join(ROOT, "database.rules.json"), "utf8")), true);
const TS = { ".sv": "timestamp" }, G = "games/123456";
const state = (s) => rest("PUT", G + "/state", s), patch = (s) => rest("PATCH", G + "/state", s), get = (p) => rest("GET", G + "/" + p);
const q = (idx, o = {}) => ({ phase: "question", idx, qKey: "q" + idx, total: 9, limitMs: 15000, nOpt: 4, labels: ["A", "B", "C", "D"], startAt: TS, ...o });
const tfr = (idx, o = {}) => q(idx, { tfr: true, tfLock: true, step: 1, tfMs: 8000, limitMs: 16000, ...o });

let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? pass++ : fail++; console.log(`  ${c ? "✔" : "✖"} ${n}`, c ? "" : x); };
const browser = await chromium.launch();
async function phone(uid, name, nim) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await ctx.route("https://www.gstatic.com/firebasejs/**", (r) => {
    const f = r.request().url().split("/").pop().split("?")[0], js = (body) => r.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
    if (f === "firebase-auth.js") return js(`const a={currentUser:{uid:${JSON.stringify(uid)},isAnonymous:true}};export const getAuth=()=>a;export const onAuthStateChanged=(x,f)=>{setTimeout(f);return()=>{}};export const signInAnonymously=async()=>{};`);
    if (f === "firebase-database.js" && !r.request().url().includes("asli")) return js(`export * from "./firebase-database.js?asli";import * as d from "./firebase-database.js?asli";export const getDatabase=(app)=>{const x=d.getDatabase(app);d.connectDatabaseEmulator(x,"127.0.0.1",${proxy.address().port},{mockUserToken:{sub:${JSON.stringify(uid)}}});return x;};`);
    js(readFileSync(join(FB, f)));
  });
  const p = await ctx.newPage(); p.on("pageerror", (e) => ok(false, "galat " + uid, e.message));
  const enter = async () => { await p.goto(B + "index.html?pin=123456"); await p.waitForSelector("#nimBox:not(.hidden)"); await p.fill("#nameIn", name); await p.fill("#nimIn", nim); if (await p.isVisible("#teamPick button")) await p.click('#teamPick [data-t="1"]'); await p.click("#btnJoin"); await p.waitForSelector("#p-join", { state: "hidden" }); };
  await enter(); return Object.assign(p, { enter });
}
const until = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
const vis = (p, s) => p.isVisible(s);
const alive = (p) => p.locator("#pBtns button:not([disabled])").count();

await rest("PUT", G + "/host", "dosen");
await rest("PATCH", G, { created: TS, state: { phase: "lobby", total: 9, teams: 2, teamScore: "avg" } });
const [A, C, D] = await Promise.all([phone("ani", "Ani Uji", "242040100001"), phone("cici", "Cici Uji", "242040100002"), phone("dedi", "Dedi Uji", "242040100003")]);

console.log("1. Kelompok: jawaban teman tidak mengunci HP lain");
await state(q(0));
for (const [p, i] of [[A, 0], [C, 1], [D, 1]]) { await p.waitForSelector("#p-q:not(.hidden)"); ok(await alive(p) === 4, "tombol masih hidup sebelum menjawab"); await p.click(`[data-i="${i}"]`); await p.waitForSelector("#p-sent:not(.hidden)"); }
ok(await until(async () => Object.keys((await get("answers/q0")) || {}).length === 3), "tiga anggota satu kelompok, tiga jawaban diterima");

console.log("2. B/S + alasan: langkah 1 terlewat");
await state(tfr(1));
await A.click('[data-t="0"]'); await C.waitForSelector('[data-t="0"]');
await until(async () => (await get("tf/q1/ani")) === 0);
await patch({ step: 2, tfMs: 3000, limitMs: 18000 });
ok(await until(async () => await alive(A) === 4), "yang memilih di langkah 1 bisa memilih alasan");
ok(await until(() => vis(C, "#p-miss")), "yang terlewat melihat layar penjelasan, bukan tombol mati", (await C.isVisible("#p-q")) ? `tombol hidup ${await alive(C)}, opacity ${await C.evaluate(() => getComputedStyle(document.querySelector("#pBtns button")).opacity)}` : "");
if (process.env.FOTO) await C.screenshot({ path: process.env.FOTO + "/terlewat.png" });

console.log("3. Waktu habis: tombol tampak mati");
await state(q(2, { limitMs: 1000 }));
await until(async () => await A.textContent("#pNum") === "Soal 3/9" && await alive(A) === 0);
ok(await A.evaluate(() => Number(getComputedStyle(document.querySelector("#pBtns button")).opacity) < 0.6), "tombol yang tidak bisa diklik tampak redup");
ok(await vis(A, "#pOver"), "ada tulisan waktu habis");
if (process.env.FOTO) await A.screenshot({ path: process.env.FOTO + "/waktu-habis.png" });

console.log("4. Halaman dimuat ulang setelah menjawab");
await state(q(3)); await until(async () => await A.textContent("#pNum") === "Soal 4/9");
await A.click('[data-i="2"]'); await until(async () => (await get("answers/q3/ani")));
await A.enter();
ok(await until(() => vis(A, "#p-sent")), "langsung tampil Jawaban terkunci, bukan tombol yang ditolak");

console.log("5. Koneksi macet diam-diam");
await state(q(4, { limitMs: 2000 }));
await until(async () => await C.textContent("#pNum") === "Soal 5/9" && await D.textContent("#pNum") === "Soal 5/9");
hang(); await C.click('[data-i="1"]');
await new Promise((r) => setTimeout(r, 300));
ok(/Mengirim/.test(await C.textContent("#p-sent")), "belum sampai server: tertulis Mengirim, bukan terkunci", await C.textContent("#p-sent"));
await new Promise((r) => setTimeout(r, 2500));
await state(q(5, { limitMs: 60000 }));
const t0 = Date.now(), back = await until(async () => await alive(D) === 4 && await D.textContent("#pNum") === "Soal 6/9", 15000);
ok(back, "HP menyambung ulang sendiri dan menerima soal berikutnya", "masih macet setelah 15 detik");
if (back) console.log(`    pulih dalam ${((Date.now() - t0) / 1000).toFixed(1)} detik`);
ok(await until(async () => await alive(C) === 4, 5000), "HP yang jawabannya tertahan juga pulih");
if (back) { await D.click('[data-i="0"]'); ok(await until(async () => (await get("answers/q5/dedi"))), "jawaban setelah pulih diterima"); }

await browser.close(); web.close(); proxy.close(); emu.kill();
console.log(`\n${pass} lulus, ${fail} gagal`); process.exit(fail ? 1 : 0);
