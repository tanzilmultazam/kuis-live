// Uji database.rules.json di emulator Realtime Database (tanpa Firebase sungguhan): node tests/rules.mjs
// Butuh Java dan berkas emulator; lokasinya lewat EMULATOR_JAR (lihat README.md di folder ini).
import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const JAR = process.env.EMULATOR_JAR || homedir() + "/.cache/firebase/emulators/firebase-database-emulator-v4.11.2.jar";
if (!existsSync(JAR)) { console.error("Berkas emulator tidak ada: " + JAR + "\nLihat tests/README.md."); process.exit(1); }
const PORT = 9000 + Math.floor(Math.random() * 900), NS = "kuis-uji", U = `http://127.0.0.1:${PORT}`;
const emu = spawn("java", ["-jar", JAR, "--host", "127.0.0.1", "--port", String(PORT)], { stdio: "ignore" });
process.on("exit", () => emu.kill());
let up = false;
for (let i = 0; i < 100 && !up; i++) { try { await fetch(U + "/.json?ns=" + NS); up = true; } catch { await new Promise((r) => setTimeout(r, 200)); } }
if (!up) { console.error("Emulator tidak menyala."); process.exit(1); }

// Emulator menerima token tanpa tanda tangan; "owner" melewati rules (dipakai untuk menyiapkan data).
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const token = (uid, extra = {}) => `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: uid, user_id: uid, aud: NS, iss: "https://securetoken.google.com/" + NS, iat: now(), exp: now() + 3600, auth_time: now(), firebase: { sign_in_provider: "anonymous" }, ...extra })}.`;
const as = { admin: "owner", dosen: token("dosen", { email: "EMAIL_DOSEN_1", email_verified: true }), ani: token("ani"), budi: token("budi") };
async function req(who, method, path, body) {
  // token pengguna lewat ?auth=; header Bearer dianggap akses admin oleh emulator
  const r = await fetch(`${U}/${path}.json?ns=${NS}${who === "admin" ? "" : "&auth=" + as[who]}`, { method, headers: who === "admin" ? { Authorization: "Bearer owner" } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { ok: r.ok, status: r.status, v: await r.json().catch(() => null) };
}
const set = async (who, path, v) => (await req(who, "PUT", path, v)).ok;
const upd = async (who, path, v) => (await req(who, "PATCH", path, v)).ok;
const get = (who, path) => req(who, "GET", path);
const TS = { ".sv": "timestamp" };
let pass = 0, fail = 0;
const ok = (c, name) => { c ? pass++ : fail++; console.log(`  ${c ? "✔" : "✖"} ${name}`); };
const yes = async (p, name) => ok((await p) === true, "boleh: " + name), no = async (p, name) => ok((await p) === false, "ditolak: " + name);

const inst = await req("admin", "PUT", ".settings/rules", JSON.parse(readFileSync(fileURLToPath(new URL("../database.rules.json", import.meta.url)), "utf8")));
ok(inst.ok, "rules diterima emulator" + (inst.ok ? "" : " " + JSON.stringify(inst.v)));

console.log("1. Kuis live: B/S + alasan terkunci di server");
{
  const g = "games/111111", q1 = { phase: "question", idx: 0, qKey: "q0", total: 2, limitMs: 20000, nOpt: 4, startAt: TS, tfr: true, tfLock: true, step: 1, tfMs: 10000 };
  await yes(set("dosen", g + "/host", "dosen"), "dosen membuka sesi");
  await yes(set("dosen", g + "/state", { phase: "lobby" }), "dosen menulis lobi");
  for (const u of ["ani", "budi"]) await yes(set(u, `${g}/players/${u}`, { name: u + " uji", at: TS }), u + " masuk");
  await no(set("ani", g + "/tf/q0/ani", 1), "memilih B/S saat lobi");
  await yes(set("dosen", g + "/state", q1), "dosen membuka langkah 1");
  await yes(set("ani", g + "/tf/q0/ani", 0), "memilih B/S di langkah 1");
  await yes(set("ani", g + "/tf/q0/ani", 1), "mengubah B/S di langkah 1");
  await no(set("ani", g + "/tf/q0/ani", 2), "nilai selain 0/1");
  await no(set("ani", g + "/tf/q0/budi", 1), "memilihkan peserta lain");
  await no(set("ani", g + "/tf/q1/ani", 1), "memilih untuk soal lain");
  ok(!(await get("budi", g + "/tf/q0/ani")).ok && !(await get("budi", g + "/tf")).ok && (await get("ani", g + "/tf/q0/ani")).v === 1 && (await get("dosen", g + "/tf/q0")).ok, "pilihan B/S hanya terbaca pemiliknya dan dosen");
  await no(set("ani", g + "/answers/q0/ani", { c: 4, at: TS }), "mengirim jawaban sebelum alasan terbuka");
  await no(set("ani", g + "/state/step", 2), "mahasiswa membuka langkah 2");
  await yes(upd("dosen", g + "/state", { step: 2, tfMs: 3000, limitMs: 13000, options: ["a", "b", "c", "d"] }), "dosen membuka langkah 2");
  await no(set("ani", g + "/tf/q0/ani", 0), "CURANG: mengubah B/S setelah alasan terbuka");
  await no(set("ani", g + "/tf/q0/ani", null), "CURANG: menghapus B/S setelah alasan terbuka");
  await no(set("budi", g + "/tf/q0/budi", 1), "CURANG: baru memilih B/S setelah alasan terbuka");
  await no(set("budi", g + "/answers/q0/budi", { c: 4, at: TS }), "CURANG: menjawab tanpa memilih B/S di langkah 1");
  await no(set("ani", g + "/answers/q0/ani", { c: 0, at: TS }), "CURANG: jawaban memuat BENAR padahal terkunci SALAH");
  await no(set("ani", g + "/answers/q0/ani", { c: 3, at: TS }), "CURANG: jawaban memuat BENAR + alasan D");
  await no(upd("ani", g, { "tf/q0/ani": 0, "answers/q0/ani": { c: 0, at: TS } }), "CURANG: mengubah B/S dan menjawab dalam satu kiriman");
  await no(set("ani", g + "/answers/q0/ani", { c: 8, at: TS }), "kode di luar rentang");
  await yes(set("ani", g + "/answers/q0/ani", { c: 6, at: TS }), "jawaban sesuai pilihan yang terkunci");
  await no(set("ani", g + "/answers/q0/ani", { c: 5, at: TS }), "menjawab dua kali");
  // sesi yang sudah berjalan dengan kode lama (tanpa tfLock) dan jenis soal lain tidak terganggu
  await yes(set("dosen", g + "/state", { ...q1, qKey: "q1", idx: 1, tfLock: null }), "sesi kode lama");
  await yes(set("budi", g + "/answers/q1/budi", { c: 7, at: TS }), "kode lama: jawaban B/S + alasan tanpa tf");
  for (const [k, st, c, bad] of [["q2", { nOpt: 2 }, 1, 2], ["q3", { nOpt: 4 }, 3, 4], ["q4", { nOpt: 4, multi: true }, 5, 16]]) {
    await set("dosen", g + "/state", { phase: "question", qKey: k, limitMs: 9000, startAt: TS, ...st });
    await no(set("ani", `${g}/answers/${k}/ani`, { c: bad, at: TS }), `${k}: kode di luar rentang`);
    await yes(set("ani", `${g}/answers/${k}/ani`, { c, at: TS }), `${k}: B/S, PG, dan PG multi tetap berjalan`);
  }
  // lebih dari satu jawaban (q4 masih aktif): pilihan boleh diganti sampai waktu habis; soal satu jawaban tidak
  await yes(set("ani", g + "/answers/q4/ani", { c: 3, at: TS }), "multi: mengganti pilihan");
  await no(set("ani", g + "/answers/q4/ani", { c: 3, at: 1000 }), "CURANG: multi memalsukan waktu jawab");
  await no(set("budi", g + "/answers/q4/ani", { c: 1, at: TS }), "mengganti pilihan peserta lain");
  ok((await get("ani", g + "/answers/q4/ani")).v?.c === 3 && !(await get("budi", g + "/answers/q4/ani")).ok && !(await get("ani", g + "/answers/q4")).ok, "jawaban hanya terbaca pemiliknya dan dosen");
  await yes(set("ani", g + "/answers/q4/ani", null), "multi: membatalkan semua pilihan");
  await yes(set("ani", g + "/answers/q4/ani", { c: 5, at: TS }), "multi: memilih lagi");
  await no(set("ani", g + "/answers/q3/ani", { c: 0, at: TS }), "mengganti jawaban soal yang sudah lewat");
  await set("admin", g + "/state/startAt", Date.now() - 10500);
  await no(set("ani", g + "/answers/q4/ani", { c: 1, at: TS }), "multi: mengganti setelah waktu habis");
  ok((await get("ani", g + "/answers/q4/ani")).v?.c === 5, "multi: pilihan terakhir yang tersimpan tetap ada");
  await set("dosen", g + "/state", { phase: "question", qKey: "q5", limitMs: 9000, startAt: TS, nOpt: 4 });
  await yes(set("ani", g + "/answers/q5/ani", { c: 1, at: TS }), "PG satu jawaban");
  await no(set("ani", g + "/answers/q5/ani", { c: 2, at: TS }), "CURANG: mengganti jawaban PG satu jawaban");
  await no(set("ani", g + "/answers/q5/ani", null), "CURANG: menghapus jawaban PG satu jawaban");
  await no(set("budi", g + "/tf/q5/budi", 1), "tf pada soal yang bukan B/S + alasan");
}

console.log("2. Tugas mandiri: alasan baru terbaca setelah B/S terkunci");
{
  const t = "tasks/uji", T0 = Date.now();
  const base = (deadline, reveal) => ({ meta: { mode: "latihan", openAt: T0 - 60000, deadline, n: 3, total: 3, nim: true, ...(reveal ? { reveal: true } : {}) },
    qs: [{ text: "P", tf: false, lim: 20, tfr: true, lock: true }, { text: "Q", tf: true, lim: 10, options: ["Benar", "Salah"] }, { text: "R", tf: false, lim: 20, tfr: true, options: ["a", "b", "c", "d"] }],
    rs: { 0: ["alasan a", "alasan b", "alasan c", "alasan d"] }, keys: [{ c: 4, tfr: true }, { c: 0 }, { c: 4, tfr: true }] });
  await yes(set("dosen", t, base(T0 + 600000)), "dosen membuat tugas");
  await yes(set("ani", t + "/nims/242040100001", "ani"), "NIM");
  await yes(set("ani", t + "/subs/ani", { name: "Ani", nim: "242040100001", pick: { 0: 0, 1: 1, 2: 2 }, code: "ABCDEFGH", start: TS }), "mulai mengerjakan");
  ok(!(await get("ani", t + "/qs/0")).ok, "ditolak: membaca soal sebelum dibuka");
  await no(set("ani", t + "/tf/ani/0", 1), "memilih B/S sebelum soal dibuka");
  await yes(set("ani", t + "/opens/ani/0", TS), "membuka soal");
  const q = await get("ani", t + "/qs/0");
  ok(q.ok && !q.v.options && !JSON.stringify(q.v).includes("alasan"), "soal yang terbaca tidak memuat teks alasan");
  for (const p of ["/rs/0", "/rs", "", "/keys/0"]) ok(!(await get("ani", t + p)).ok, `CURANG ditolak: membaca ${p || "/"} sebelum B/S terkunci`);
  await no(set("ani", t + "/answers/ani/0", { c: 4, at: TS }), "menjawab sebelum memilih B/S");
  await no(set("ani", t + "/tf/ani/0", 5), "nilai selain 0/1");
  await no(set("budi", t + "/tf/ani/0", 1), "memilihkan peserta lain");
  await yes(set("ani", t + "/tf/ani/0", 1), "mengunci SALAH");
  ok((await get("ani", t + "/rs/0")).v?.[0] === "alasan a", "alasan terbaca setelah terkunci");
  await no(set("ani", t + "/tf/ani/0", 0), "CURANG: mengubah B/S setelah membaca alasan");
  await no(set("ani", t + "/tf/ani/0", null), "CURANG: menghapus B/S setelah membaca alasan");
  ok(!(await get("budi", t + "/rs/0")).ok && !(await get("budi", t + "/tf/ani")).ok, "peserta lain tidak bisa membaca alasan maupun pilihan");
  ok(!(await get("ani", t + "/keys/0")).ok, "ditolak: kunci sebelum menjawab");
  await no(set("ani", t + "/answers/ani/0", { c: 1, at: TS }), "CURANG: jawaban memuat BENAR padahal terkunci SALAH");
  await yes(set("ani", t + "/answers/ani/0", { c: 5, at: TS }), "jawaban sesuai pilihan yang terkunci");
  ok((await get("ani", t + "/keys/0")).ok, "Latihan: kunci terbaca setelah menjawab");
  await set("ani", t + "/opens/ani/1", TS); await yes(set("ani", t + "/answers/ani/1", { c: 1, at: TS }), "B/S biasa tetap berjalan");
  await set("ani", t + "/opens/ani/2", TS); await yes(set("ani", t + "/answers/ani/2", { c: 7, at: TS }), "tugas lama (tanpa lock) tetap berjalan");
  // lebih dari satu jawaban: draf boleh diganti, kunci Latihan tertutup sampai dikunci atau waktu habis
  {
    const a = t + "/answers/ani/3", at = async () => (await get("ani", a)).v.at;
    await set("admin", t + "/subs/ani/pick/3", 3); await set("admin", t + "/qs/3", { text: "M", lim: 20, multi: true, options: ["a", "b", "c", "d"] }); await set("admin", t + "/keys/3", { c: 5, multi: true });
    await set("ani", t + "/opens/ani/3", TS);
    await yes(set("ani", a, { c: 1, at: TS, draft: true }), "multi: menyimpan draf");
    ok(!(await get("ani", t + "/keys/3")).ok, "CURANG ditolak: membaca kunci Latihan selama masih draf");
    await yes(set("ani", a, { c: 3, at: TS, draft: true }), "multi: mengganti draf");
    await no(set("ani", a, { c: 5, at: await at() }), "CURANG: mengganti pilihan dengan waktu lama");
    await yes(set("ani", a, { c: 3, at: await at() }), "multi: mengunci draf, waktu perubahan terakhir dipertahankan");
    ok((await get("ani", t + "/keys/3")).ok, "Latihan: kunci terbaca setelah terkunci");
    for (const v of [{ c: 5, at: TS }, { c: 5, at: TS, draft: true }, null]) await no(set("ani", a, v), "CURANG: mengubah jawaban multi yang sudah terkunci");
    await set("admin", a, { c: 3, at: 1, draft: true }); await set("admin", t + "/opens/ani/3", Date.now() - 30000);
    await no(set("ani", a, { c: 5, at: TS, draft: true }), "multi: mengganti draf setelah waktu habis");
    ok((await get("ani", t + "/keys/3")).ok, "Latihan: draf yang waktunya habis, kunci terbaca");
    await set("ani", t + "/opens/ani/1", TS); await set("admin", t + "/answers/ani/1", null);
    await no(set("ani", t + "/answers/ani/1", { c: 1, at: TS, draft: true }), "CURANG: draf pada soal satu jawaban");
    await yes(set("ani", t + "/answers/ani/1", { c: 1, at: TS }), "soal satu jawaban langsung terkunci");
  }
  // waktu habis
  await set("admin", t + "/tf/ani/0", null); await set("admin", t + "/opens/ani/0", Date.now() - 30000);
  await no(set("ani", t + "/tf/ani/0", 1), "mengunci B/S setelah waktu soal habis");
  // pembahasan setelah deadline
  for (const [reveal, fin, want] of [[true, true, true], [true, false, false], [false, true, false]]) {
    await set("admin", t + "/meta", base(Date.now() - 1000, reveal).meta); await set("admin", t + "/fin/ani", fin ? 1 : null);
    ok((await get("ani", t + "/rs/0")).ok === want, `setelah deadline, tampilkan kunci=${reveal}, selesai=${fin}: alasan ${want ? "terbaca" : "tertutup"}`);
  }
}
console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
