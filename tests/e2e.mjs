// Uji otomatis Kuis Live (mode demo, tanpa Firebase).
// Jalankan dari akar repo:  node tests/e2e.mjs
// Butuh Playwright + Chromium:  npm i -D playwright && npx playwright install chromium
// Semua data uji fiktif dan dibuat di folder sementara (bukan file soal/hasil asli).
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join as pjoin, extname, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = pjoin(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = await import("playwright")); }

/* ---------- server statis ---------- */
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const server = createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const body = await readFile(pjoin(ROOT, p === "/" ? "index.html" : p));
    res.writeHead(200, { "content-type": TYPES[extname(p)] || "application/octet-stream" }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const B = `http://localhost:${server.address().port}/`;

/* ---------- alat uji ---------- */
let pass = 0, fail = 0;
const ok = (cond, name, extra = "") => { if (cond) { pass++; console.log("  ✔", name); } else { fail++; console.log("  ✖", name, extra); } };
const T = await mkdtemp(pjoin(tmpdir(), "kuislive-"));
const fx = async (name, text) => { const p = pjoin(T, name); await writeFile(p, text); return p; };
const readDl = async (dl) => readFileSync(await dl.path(), "utf8").replace(/^\uFEFF/, "");

const QUIZ = await fx("mini.txt", "soal;A;B;C;D;kunci;penjelasan;waktu\nSoal satu;Opsi a;Opsi b;Opsi c;Opsi d;B;x;8\nPernyataan dua.;S;y\n");
const LONG = await fx("panjang.txt", "soal;A;B;C;D;kunci\n" + Array.from({ length: 6 }, (_, i) =>
  `Soal ${i};pendek;pendek;jawaban yang jauh lebih panjang dan lengkap sekali;pendek;C`).join("\n"));
const HASIL = (rows) => '"Peringkat";"Nama/NIM";"Skor";"Jumlah benar";"Nilai 0-100";"S1";"S2"\n' +
  rows.map((r, i) => `"${i + 1}";"${r[0]}";"1000";"${r[1] / 50}";"${r[1]}";"1";"1"`).join("\n");
const H1 = await fx("h1.csv", HASIL([["Ani Lestari / 242040100001", 100], ["Budi Santoso / 242040100002", 50], ["Cici / 24020400", 0]]));
const H2 = await fx("h2.csv", HASIL([["Ani Lestari/242040100001", 50], ["Budi Santoso", 100], ["Cici / 242040100003", 100]]));

const browser = await chromium.launch();
const errors = [];
async function hostPage(ctx) {
  const h = await ctx.newPage(); h.on("pageerror", (e) => errors.push("host: " + e.message));
  h.on("dialog", (d) => d.accept(d.type() === "prompt" ? "HAPUS" : undefined));
  await h.setViewportSize({ width: 1300, height: 900 });
  await h.goto(B + "host.html?demo=1"); await h.click("#btnLogin"); await h.waitForTimeout(300);
  return h;
}
async function play(h, title, opts = {}) {
  await h.selectOption("#limit", String(opts.limit || 10)); await h.selectOption("#teams", String(opts.teams || 0));
  for (const id of ["shuffleQ", "shuffleOpt"]) await h.setChecked("#" + id, !!opts[id]);
  await h.setChecked("#requireNim", opts.nim !== false);
  await h.locator("#bankBody tr", { hasText: title }).first().locator("[data-act=play]").click();
  await h.waitForTimeout(400);
  return (await h.textContent("#pin")).trim();
}
async function join(ctx, pin, name, nim, team) {
  const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(name + ": " + e.message));
  await p.goto(B + `index.html?demo=1&pin=${pin}`); await p.waitForTimeout(400);
  await p.fill("#nameIn", name); if (nim) await p.fill("#nimIn", nim);
  if (team) await p.click(`#teamPick button[data-t="${team}"]`);
  await p.click("#btnJoin"); await p.waitForTimeout(400);
  return p;
}
async function answerAll(h, plays) { // plays: [[page, index], ...]
  for (const [p, i] of plays) { await p.waitForSelector("#p-q:not(.hidden)"); await p.click(`.pbtn[data-i="${i}"]`); }
  await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 15000 });
}
const next = async (h) => { await h.click("#btnToRace"); await h.click("#btnNext"); };

/* ---------- 1. Unit: parser, peringatan mutu, pencocokan rekap ---------- */
console.log("1. Fungsi murni");
{
  const p = await browser.newPage(); await p.goto(B + "index.html?demo=1");
  ok(/disimpan|digunakan/i.test(await p.locator("details.privacy").textContent()), "pemberitahuan privasi di layar masuk mahasiswa");
  const r = await p.evaluate(async () => {
    const c = await import("./common.js?test"); const k = await import("./rekap.js?test");
    const qs = c.parseQuestions("soal;A;B;C;D;kunci;penjelasan;waktu\nS1;a;b;c;d;A;x;30\nP2.;S;y;10\nP3.;B\n");
    let bad = ""; try { c.parseQuestions("P;B;x;abc"); } catch (e) { bad = e.message; }
    const long = c.qualityWarnings(c.parseQuestions(Array.from({ length: 6 }, () => "Q;a;b;jawaban panjang sekali sekali;c;C").join("\n")));
    const tf = c.qualityWarnings(c.parseQuestions("Selalu x.;S\nMustahil y.;S\nPenuh z.;S\nBiasa.;B"));
    const st = k.matchStudents([{ id: "a", date: "2026-01-01", nQ: 2, rows: [{ name: "Ani / 242040100001", nilai: 50 }, { name: "Budi", nilai: 80 }] },
      { id: "b", date: "2026-01-02", nQ: 2, rows: [{ name: "Ani Lestari 242040100001", nilai: 100 }, { name: "Budi / 242040100002", nilai: 60 }] }]);
    return { times: qs.map((q) => q.time || 0), tf: qs.map((q) => q.tf), bad, long: long.length, tf2: tf.length, n: st.length,
      ani: st.find((x) => x.nim === "242040100001")?.avgAttended, budi: st.find((x) => x.nim === "242040100002")?.attended };
  });
  ok(JSON.stringify(r.times) === "[30,10,0]", "kolom waktu per soal terbaca (PG 30, B/S 10, kosong 0)");
  ok(JSON.stringify(r.tf) === "[false,true,true]", "jenis soal campuran dikenali");
  ok(/waktu harus angka/.test(r.bad), "waktu tidak valid ditolak");
  ok(r.long === 1, "peringatan kunci opsi terpanjang");
  ok(r.tf2 === 1, "peringatan kata mutlak B/S");
  ok(r.n === 2 && r.ani === 75 && r.budi === 2, "pencocokan NIM dan nama lintas kuis", JSON.stringify(r));
  await p.close();
}

/* ---------- 2. Kuis individu + waktu per soal + CSV + analisis ---------- */
console.log("2. Kuis individu");
{
  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  const [tpl] = await Promise.all([h.waitForEvent("download"), h.click("button.btnTemplate")]);
  ok((await readDl(tpl)).includes("KAIDAH MUTU SOAL"), "unduh template soal");
  const [pr] = await Promise.all([h.waitForEvent("download"), h.click("button.btnPrompt")]);
  ok((await readDl(pr)).includes("Kaidah mutu"), "unduh prompt AI");
  await h.setInputFiles("#importFiles", [QUIZ, LONG]); await h.waitForTimeout(400);
  ok(await h.locator(".warnchip").count() === 1, "label ⚠ pola kunci di bank soal");
  const pin = await play(h, "mini");
  const A = await join(ctx, pin, "Ani Lestari", "242040100001"), Bb = await join(ctx, pin, "Budi Santoso", "242040100002");
  await h.click("#btnStart"); await h.waitForSelector("#s-question:not(.hidden)");
  ok((await h.textContent("#countdown")).trim() === "8", "soal 1 memakai waktu 8 detik dari CSV");
  await answerAll(h, [[A, 1], [Bb, 0]]); await next(h);
  ok(Number(await h.textContent("#countdown")) > 8, "soal 2 memakai waktu sesi (10 detik)");
  await answerAll(h, [[A, 1]]); await next(h);
  await h.waitForSelector("#s-end:not(.hidden)");
  const [dl] = await Promise.all([h.waitForEvent("download"), h.click("#btnCsv")]);
  const csv = await readDl(dl);
  ok(/"Ani Lestari \/ 242040100001";"\d+";"2";"100";"1";"1";"B";"S"/.test(csv), "CSV hasil: skor, benar, huruf jawaban", csv.split("\n")[1]);
  ok(/"KUNCI".*"B";"S"/.test(csv), "CSV hasil: baris KUNCI");
  await h.click("#btnAnalysis");
  ok((await h.locator("#anTable tr").count()) === 3, "analisis butir soal tampil");
  await ctx.close();
}

/* ---------- 3. Mode kelompok + ubah data + keluar + NIM ganda + keluarkan peserta ---------- */
console.log("3. Kelompok, data peserta, NIM ganda");
{
  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  await h.setInputFiles("#importFiles", [QUIZ]); await h.waitForTimeout(300);
  await h.selectOption("#vehicle", "car");
  const pin = await play(h, "mini", { teams: 3 });
  const A = await join(ctx, pin, "Ani Lestari", "242040100001", 1);
  const Bb = await join(ctx, pin, "Budi Santoso", "242040100002", 1);
  const C = await join(ctx, pin, "Cici Dewi", "242040100003", 2);
  const dup = await join(ctx, pin, "Ani Palsu", "242040100001", 3);
  ok(/sudah dipakai/.test(await dup.textContent("#joinMsg")), "NIM ganda ditolak");
  const bad = await join(ctx, pin, "Dodi", "24204A", 3);
  ok(/hanya boleh berisi angka/.test(await bad.textContent("#joinMsg")), "NIM berhuruf ditolak");
  await C.click("#btnEdit"); await C.click('#teamPick button[data-t="3"]'); await C.click("#btnJoin"); await C.waitForTimeout(300);
  ok((await C.textContent("#myData")).includes("Kelompok 3"), "ubah kelompok di lobi");
  const E2 = await join(ctx, pin, "Salah Masuk", "242040100009", 2);
  await E2.click("#btnLeave"); await h.waitForTimeout(300);
  ok((await h.textContent("#nPlayers")).trim() === "3", "keluar di lobi");
  const K = await join(ctx, pin, "Dikeluarkan Dosen", "242040100010", 2); await h.waitForTimeout(300);
  await h.locator("#chips .chip", { hasText: "Dikeluarkan" }).locator(".kick").click(); await h.waitForTimeout(400);
  ok(/dikeluarkan/.test(await K.textContent("#joinMsg")) && (await h.textContent("#nPlayers")).trim() === "3", "dosen mengeluarkan peserta");
  await h.click("#btnStart");
  ok(await A.isHidden("#lobbyActs"), "tombol ubah/keluar hilang setelah mulai");
  await answerAll(h, [[A, 1], [Bb, 0], [C, 1]]);
  ok(/ada anggota yang salah/.test(await A.textContent("#resTeam")), "nilai kelompok terpengaruh anggota yang salah");
  await h.click("#btnToRace"); await h.waitForTimeout(300);
  ok((await h.locator("#track .lane.car").count()) === 2 && (await h.textContent("#track")).includes("Kelompok"), "pacuan mobil per kelompok");
  await h.click("#btnNext"); await answerAll(h, [[A, 1], [Bb, 1], [C, 1]]); await next(h);
  await h.waitForSelector("#s-end:not(.hidden)");
  ok(await h.isVisible("#finalTeam"), "tabel peringkat kelompok");
  await ctx.close();
}

/* ---------- 4. Pemulihan sesi + acak + tanpa NIM ---------- */
console.log("4. Pemulihan sesi, acak, tanpa NIM");
{
  const ctx = await browser.newContext(); const h = await hostPage(ctx);
  await h.setInputFiles("#importFiles", [QUIZ]); await h.waitForTimeout(300);
  const pin = await play(h, "mini", { nim: false, shuffleOpt: true });
  const p0 = await ctx.newPage(); await p0.goto(B + `index.html?demo=1&pin=${pin}`); await p0.waitForTimeout(400);
  ok(await p0.isHidden("#nimIn"), "kolom NIM tersembunyi bila tidak wajib");
  await p0.fill("#nameIn", "Peserta Umum"); await p0.click("#btnJoin"); await p0.waitForTimeout(300);
  await h.click("#btnStart"); await p0.waitForSelector("#p-q:not(.hidden)");
  await p0.click('.pbtn[data-i="0"]'); await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 15000 });
  await h.reload(); await h.waitForTimeout(800);
  ok(await h.isVisible("#resumeBox"), "tawaran lanjutkan sesi setelah refresh");
  await h.click("#btnResume"); await h.waitForTimeout(1600);
  ok(await h.isVisible("#s-race"), "sesi dilanjutkan ke pacuan");
  await h.click("#btnNext"); await p0.waitForSelector("#p-q:not(.hidden)");
  await h.reload(); await h.waitForTimeout(800); await h.click("#btnResume"); await h.waitForTimeout(300);
  ok(await h.isVisible("#s-question"), "dilanjutkan di tengah soal");
  await p0.click('.pbtn[data-i="1"]'); await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 15000 }); await next(h);
  await h.waitForSelector("#s-end:not(.hidden)");
  ok((await h.locator("#final").innerText()).includes("Peserta Umum"), "hasil akhir utuh setelah dua kali refresh");
  await h.click("#btnHome"); await h.waitForTimeout(300);
  ok(await h.evaluate(() => localStorage.getItem("kuislive_session") === null), "salinan sesi dibersihkan setelah selesai");
  await ctx.close();
}

/* ---------- 5. Kategori mata kuliah, rekap, gabung, cadangan ---------- */
console.log("5. Mata kuliah, rekap nilai, cadangan");
{
  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  for (const [t, c] of [["Forensik 1", "Digital Forensik"], ["Kontrak 1", "Hukum Kontrak"]]) {
    await h.click("#btnNew"); await h.fill("#title", t); await h.fill("#qCourse", c); await h.fill("#paste", "Pernyataan.;B"); await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  }
  await h.locator("#courseTabs button", { hasText: "Digital Forensik" }).click();
  ok((await h.locator("#bankBody tr").count()) === 1, "tab mata kuliah menyaring bank soal");
  await h.click("#rekapPanel summary"); await h.fill("#rkImpCourse", "Uji Rekap");
  await h.fill("#rkImpDate", "2026-01-01"); await h.setInputFiles("#rkImport", [H1]); await h.waitForTimeout(300);
  await h.fill("#rkImpDate", "2026-01-08"); await h.setInputFiles("#rkImport", [H2]); await h.waitForTimeout(400);
  await h.selectOption("#rkCourse", "Uji Rekap"); await h.waitForTimeout(200);
  const rows = async () => (await h.locator("#rkMatrix tr").allInnerTexts()).slice(1);
  ok((await rows()).length === 4, "rekap: 4 baris (Cici dengan NIM salah ketik terpisah)", (await rows()).join(" // "));
  ok((await rows())[0].includes("24020400"), "rekap bawaan urut NIM");
  await h.click('#rkMatrix th[data-sort="avgA"]');
  ok(/Ani|Cici/.test((await rows())[0]) && (await rows())[0].includes("100.0"), "urut rata-rata tertinggi");
  await h.locator("#rkMatrix tr", { hasText: "24020400" }).first().locator(".rksel").check();
  await h.locator("#rkMatrix tr", { hasText: "242040100003" }).locator(".rksel").check();
  await h.click("#rkMerge"); await h.waitForTimeout(400);
  ok((await rows()).length === 3 && (await rows()).some((r) => r.includes("(digabung)") && r.includes("242040100003")), "gabungkan baris NIM salah ketik");
  await h.locator("#rkMatrix tr", { hasText: "(digabung)" }).locator(".rksel").check();
  await h.click("#rkSplit"); await h.waitForTimeout(400);
  ok((await rows()).length === 4, "pisahkan lagi");
  const [bk] = await Promise.all([h.waitForEvent("download"), h.click("#btnBackup")]);
  const backup = JSON.parse(await readDl(bk));
  ok(Object.keys(backup.bank).length === 2 && Object.keys(backup.rekap).length === 2, "unduh cadangan bank + rekap");
  await h.click("#rkDelAll"); await h.waitForTimeout(400);
  ok(await h.isVisible("#rkEmpty"), "hapus semua rekap satu mata kuliah");
  const bp = await fx("cadangan.json", JSON.stringify(backup));
  await h.setInputFiles("#restoreFile", bp); await h.waitForTimeout(500);
  ok(/2 rekap baru/.test(await h.textContent("#backupMsg")), "pulihkan dari cadangan", await h.textContent("#backupMsg"));
  await ctx.close();
}

await browser.close(); server.close();
if (errors.length) { fail += errors.length; console.log("Galat JavaScript di halaman:\n  " + errors.join("\n  ")); }
console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
