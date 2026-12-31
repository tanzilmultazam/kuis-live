// Uji otomatis Kuis Live (mode demo, tanpa Firebase).
// Jalankan dari akar repo:  node tests/e2e.mjs
// Butuh Playwright + Chromium:  npm i -D playwright && npx playwright install chromium
// Semua data uji fiktif dan dibuat di folder sementara (bukan file soal/hasil asli).
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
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
// Sebagian bagian saja (untuk dijalankan paralel): BAGIAN=1,2,3 node tests/e2e.mjs
const only = (process.env.BAGIAN || "").split(",").filter(Boolean).map(Number), run = (n) => !only.length || only.includes(n);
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
  await h.evaluate(() => window.kuisSetTab && window.kuisSetTab("bank"));
  await h.selectOption("#limit", String(opts.limit || 10)); await h.selectOption("#teams", String(opts.teams || 0));
  for (const id of ["shuffleQ", "shuffleOpt", "fileTime"]) await h.setChecked("#" + id, !!opts[id]);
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
const tab = (h, t) => h.evaluate((x) => window.kuisSetTab(x), t); // tab beranda dosen: bank | tugas | rekap
const next = async (h) => { await h.click("#btnToRace"); await h.click("#btnNext"); };

/* ---------- 1. Unit: parser, peringatan mutu, pencocokan rekap ---------- */
if (run(1)) {
console.log("1. Fungsi murni");

  const p = await browser.newPage(); await p.goto(B + "index.html?demo=1");
  ok(/disimpan|digunakan/i.test(await p.locator("details.privacy").textContent()), "pemberitahuan privasi di layar masuk mahasiswa");
  const r = await p.evaluate(async () => {
    const c = await import("./common.js?test"); const k = await import("./rekap.js?test");
    const qs = c.parseQuestions("soal;A;B;C;D;kunci;penjelasan;waktu\nS1;a;b;c;d;A;x;30\nP2.;S;y;10\nP3.;B\n");
    let bad = ""; try { c.parseQuestions("P;B;x;abc"); } catch (e) { bad = e.message; }
    const long = c.qualityWarnings(c.parseQuestions(Array.from({ length: 6 }, () => "Q;a;b;jawaban panjang sekali sekali;c;C").join("\n")));
    const tf = c.qualityWarnings(c.parseQuestions("Selalu x.;S\nMustahil y.;S\nPenuh z.;S\nBiasa.;B"));
    const ov = "Undang-undang induk transaksi elektronik adalah;UU Penguatan Sektor Keuangan;UU Informasi dan Transaksi Elektronik;UU Perdagangan;UU Pelindungan Data Pribadi;B";
    const g1 = c.guessSim(c.parseQuestions(Array.from({ length: 10 }, () => ov).join("\n")));
    const fair = c.guessSim(c.parseQuestions(Array.from({ length: 12 }, (_, i) => `Soal ${i};opsi satu;opsi dua;opsi tiga;opsi empat;${"ABCD"[i % 4]}`).join("\n")));
    const mix = c.parseQuestions([...Array.from({ length: 30 }, (_, i) => `PG ${i};a;b;c;d;A`), ...Array.from({ length: 10 }, (_, i) => `BS ${i}.;B`), ...Array.from({ length: 10 }, (_, i) => `M ${i};a;b;c;d;AC`)].join("\n"));
    let strat = true, u = {};
    for (let r = 0; r < 4; r++) { const pk = c.pickQuestions(mix, 10, u, true); u = pk.used; const k = c.kindsOf(pk.picked); if (!(k.mc === 6 && k.tf === 2 && k.multi === 2)) strat = false; }
    const small = c.guessSim(c.parseQuestions(Array.from({ length: 5 }, () => ov).join("\n")));
    const st = k.matchStudents([{ id: "a", date: "2026-01-01", nQ: 2, rows: [{ name: "Ani / 242040100001", nilai: 50 }, { name: "Budi", nilai: 80 }] },
      { id: "b", date: "2026-01-02", nQ: 2, rows: [{ name: "Ani Lestari 242040100001", nilai: 100 }, { name: "Budi / 242040100002", nilai: 60 }] }]);
    return { strat, ov: g1.rows[0].warn && g1.rows[0].rate === 1, fair: fair.rows.every((x) => !x.warn) && Math.abs(fair.base - 0.25) < 1e-9, small: small.rows.every((x) => !x.warn),
      ovText: /Kesamaan kata/.test(c.guessText(g1)),
      times: qs.map((q) => q.time || 0), tf: qs.map((q) => q.tf), bad, long: long.length, tf2: tf.length, n: st.length,
      ani: st.find((x) => x.nim === "242040100001")?.avgAttended, budi: st.find((x) => x.nim === "242040100002")?.attended };
  });
  ok(JSON.stringify(r.times) === "[30,10,0]", "kolom waktu per soal terbaca (PG 30, B/S 10, kosong 0)");
  ok(JSON.stringify(r.tf) === "[false,true,true]", "jenis soal campuran dikenali");
  ok(/waktu harus angka/.test(r.bad), "waktu tidak valid ditolak");
  ok(r.long === 1, "peringatan kunci opsi terpanjang");
  ok(r.tf2 === 1, "peringatan kata mutlak B/S");
  ok(r.ov && r.ovText, "uji tebakan: kunci satu-satunya opsi yang mengulang kata soal ditandai");
  ok(r.strat, "Jumlah soal: jatah per jenis soal sebanding isi bank (6 PG, 2 B/S, 2 multi dari 10)");
  ok(r.fair, "uji tebakan: soal setara tidak ditandai");
  ok(r.small, "uji tebakan: paket < 8 soal tidak ditandai");
  ok(r.n === 2 && r.ani === 75 && r.budi === 2, "pencocokan NIM dan nama lintas kuis", JSON.stringify(r));
  await p.close();
}

/* ---------- 2. Kuis individu + waktu per soal + CSV + analisis ---------- */
if (run(2)) {
console.log("2. Kuis individu");

  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  const [tpl] = await Promise.all([h.waitForEvent("download"), h.click("button.btnTemplate")]);
  ok((await readDl(tpl)).includes("KAIDAH MUTU SOAL"), "unduh template soal");
  const [pr] = await Promise.all([h.waitForEvent("download"), h.click("button.btnPrompt")]);
  ok((await readDl(pr)).includes("Kaidah mutu"), "unduh prompt AI");
  await h.setInputFiles("#importFiles", [QUIZ, LONG]); await h.waitForTimeout(400);
  ok(await h.locator(".warnchip").count() === 1, "label ⚠ pola kunci di bank soal");
  const pin = await play(h, "mini", { fileTime: true });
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
if (run(3)) {
console.log("3. Kelompok, data peserta, NIM ganda");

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
  const rb = await C.textContent("#rulesBody");
  ok(rb.includes("Kelompok 3") && /dibagi <b>jumlah anggota<\/b>|dibagi jumlah anggota/.test(await C.innerHTML("#rulesBody")), "HP: panel aturan menjelaskan kelompok dan cara nilai kelompok", rb.slice(-200));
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
if (run(4)) {
console.log("4. Pemulihan sesi, acak, tanpa NIM");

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
if (run(5)) {
console.log("5. Mata kuliah, rekap nilai, cadangan");

  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  for (const [t, c] of [["Forensik 1", "Digital Forensik"], ["Kontrak 1", "Hukum Kontrak"]]) {
    await h.click("#btnNew"); await h.fill("#title", t); await h.fill("#qCourse", c); await h.fill("#paste", "Pernyataan.;B"); await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  }
  await h.locator("#courseTabs button", { hasText: "Digital Forensik" }).click();
  ok((await h.locator("#bankBody tr").count()) === 1, "tab mata kuliah menyaring bank soal");
  await tab(h, "rekap"); await h.click("#rekapPanel details:has(#rkImpCourse) summary"); await h.fill("#rkImpCourse", "Uji Rekap");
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
  await tab(h, "bank"); const [bk] = await Promise.all([h.waitForEvent("download"), h.click("#btnBackup")]); await tab(h, "rekap");
  const backup = JSON.parse(await readDl(bk));
  ok(Object.keys(backup.bank).length === 2 && Object.keys(backup.rekap).length === 2, "unduh cadangan bank + rekap");
  await h.click("#rkDelAll"); await h.waitForTimeout(400);
  ok(await h.isVisible("#rkEmpty"), "hapus semua rekap satu mata kuliah");
  const bp = await fx("cadangan.json", JSON.stringify(backup));
  await h.setInputFiles("#restoreFile", bp); await h.waitForTimeout(500);
  ok(/2 rekap baru/.test(await h.textContent("#backupMsg")), "pulihkan dari cadangan", await h.textContent("#backupMsg"));
  await ctx.close();
}

/* ---------- 6. Isi file nilai SIAKAD ---------- */
// File SIAKAD tiruan (struktur sama dengan unduhan SIAKAD UMSIDA, data fiktif) dibuat dengan openpyxl.
const PY = `import openpyxl, sys
from openpyxl.styles import Protection
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Nilai UAS"
ws["A1"] = "NILAI AKHIR MAHASISWA"; ws["A2"] = "Mata Kuliah: HKM00000 - UJI - 1A"
for c, t in zip("ABCDEGHI", ["NIM", "Nama", "Kehadiran", "Partisipasi", "Quiz (Total Bobot: 100%)", "Nilai Quiz Terbobot", "UTS (Total Bobot: 100%)", "Nilai UTS Terbobot"]): ws[c + "5"] = t
ws.merge_cells("E5:F5"); ws["E6"] = "CPMK0001(50)"; ws["F6"] = "CPMK0002(50)"; ws["H6"] = "CPMK0001(100)"
ws["J5"] = "Nilai Akhir"; ws["K5"] = "Nilai Huruf"
for i, (nim, nm) in enumerate([("242040100001", "ANI LESTARI"), ("242040100002", "BUDI SANTOSO"), ("242040100099", "TIDAK IKUT")]):
    r = 8 + i
    ws[f"A{r}"] = nim; ws[f"B{r}"] = nm; ws[f"C{r}"] = 90.0; ws[f"D{r}"] = 0; ws[f"E{r}"] = 0; ws[f"F{r}"] = 0; ws[f"H{r}"] = 70
    ws[f"G{r}"] = f"=ROUND((((0.5000*E{r})+(0.5000*F{r}))/100)*100, 3)"; ws[f"I{r}"] = f"=ROUND(H{r}, 3)"
    ws[f"J{r}"] = f"=ROUND((0.5*C{r}+0.5*D{r}+2*G{r}+2*I{r})/5, 3)"
    ws[f"K{r}"] = f'=IF(J{r}>=85,"A",IF(J{r}>=80,"A-",IF(J{r}>=75,"B+",IF(J{r}>=70,"B",IF(J{r}>=65,"B-",IF(J{r}>=60,"C+",IF(J{r}>=55,"C",IF(J{r}>=40,"D","E"))))))))'
    for c in "ABCDEF": ws[f"{c}{r}"].protection = Protection(locked=False)
ws.protection.sheet = True
wb.save(sys.argv[1])
if len(sys.argv) > 2:  # tiru file yang disimpan ulang di Excel: rumus bersama (<f t="shared" si="N"/>)
    import zipfile, re, shutil
    src = sys.argv[1] + ".tmp"; shutil.move(sys.argv[1], src)
    zi = zipfile.ZipFile(src); zo = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
    for it in zi.infolist():
        d = zi.read(it.filename)
        if it.filename == "xl/worksheets/sheet1.xml":
            x = d.decode()
            for si, col in enumerate("GIJK"):
                x = x.replace(f'<c r="{col}8"', f'<c r="{col}8" data-m="{si}"', 1)
                x = re.sub(rf'(<c r="{col}8"[^>]*>)<f>', rf'\\1<f t="shared" ref="{col}8:{col}10" si="{si}">', x)
                x = re.sub(rf'(<c r="{col}(9|10)"[^>]*>)<f>[^<]*</f>', rf'\\1<f t="shared" si="{si}"/>', x)
                x = x.replace(f' data-m="{si}"', "")
            d = x.encode()
        zo.writestr(it, d)
    zo.close()
`;
const CHECK = `import openpyxl, sys, json
ws = openpyxl.load_workbook(sys.argv[1], data_only=True).active
f = openpyxl.load_workbook(sys.argv[1]).active
print(json.dumps({"prot": ws.protection.sheet, "rows": [[ws[f"{c}{r}"].value for c in "ACDEFHJK"] for r in (8, 9, 10)], "formula": f["J8"].value}))
`;
if (run(6)) console.log("6. Isi file nilai SIAKAD");
for (const variant of run(6) ? ["biasa", "rumus bersama"] : []) {
  if (variant !== "biasa") console.log("  -- file dengan rumus bersama (disimpan ulang di Excel)");
  const { spawnSync } = await import("node:child_process");
  const xin = pjoin(T, `Nilai_UAS_UJI_${variant.replace(" ", "_")}.xlsx`), py = await fx("mk.py", PY), chk = await fx("chk.py", CHECK);
  const mk = spawnSync("python3", variant === "biasa" ? [py, xin] : [py, xin, "shared"], { encoding: "utf8" });
  if (mk.status !== 0) console.log("  (dilewati: butuh python3 + openpyxl)", mk.stderr.split("\n").slice(-2).join(" "));
  else {
    const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
    const S1 = await fx(`s1-${variant}.csv`, HASIL([["Ani Lestari / 242040100001", 80], ["Budi Santoso / 242040100002", 0], ["Orang Luar / 242040100777", 50]]));
    const S2 = await fx(`s2-${variant}.csv`, HASIL([["Ani Lestari / 242040100001", 100]]));
    await tab(h, "rekap"); await h.click("#rekapPanel details:has(#rkImpCourse) summary").catch(() => {});
    await h.fill("#rkImpCourse", "Uji SIAKAD " + variant); await h.fill("#rkImpDate", "2026-02-01"); await h.setInputFiles("#rkImport", [S1]); await h.waitForTimeout(300);
    await h.fill("#rkImpDate", "2026-02-08"); await h.setInputFiles("#rkImport", [S2]); await h.waitForTimeout(300);
    await h.selectOption("#rkCourse", "Uji SIAKAD " + variant); await h.waitForTimeout(200);
    await h.click("#skPanel summary"); await h.setInputFiles("#skFile", xin); await h.waitForTimeout(400);
    ok((await h.textContent("#skFileInfo")).includes("3 mahasiswa"), "file SIAKAD terbaca", await h.textContent("#skErr"));
    ok(await h.locator('.skmap[data-k="UTS|CPMK0001"]').first().isDisabled(), "kolom terkunci tidak bisa dicentang");
    ok(!(await h.locator("#skGrid").innerText()).includes("Kehadiran"), "kolom Kehadiran tidak ditawarkan");
    for (const [k, i] of [["Quiz|CPMK0001", 0], ["Quiz|CPMK0001", 1], ["Quiz|CPMK0002", 1], ["Partisipasi", 0], ["Partisipasi", 1]]) {
      await h.locator(`.skmap[data-k="${k}"]`).nth(i).check(); await h.waitForTimeout(150);
    }
    const msg = await h.textContent("#skMsg");
    ok(/1 peserta kuis tidak ada di file SIAKAD/.test(msg) && msg.includes("242040100777"), "peserta di luar file SIAKAD dilaporkan", msg);
    const prev = await h.locator("#skPreview tr").allInnerTexts();
    ok(prev[1].includes("90") && prev[1].includes("100") && /B\+|A/.test(prev[1]), "pratinjau nilai akhir dan huruf", prev[1]);
    ok(prev.slice(1).every((r) => /\s[A-E][+-]?\s*$/.test(r)), "nilai akhir + huruf terisi di semua baris", prev.slice(1).join(" // "));
    const [dl] = await Promise.all([h.waitForEvent("download"), h.click("#skDownload")]);
    const out = pjoin(T, `out-${variant}.xlsx`); await dl.saveAs(out);
    const r = JSON.parse(spawnSync("python3", [chk, out], { encoding: "utf8" }).stdout || "{}");
    const [ani, budi, absen] = r.rows || [[], [], []];
    // Ani: Quiz1 = (80+100)/2 = 90, Quiz2 = 100 (K2 saja), Partisipasi 100; Budi: 0 -> 5, ikut 1 dari 2 -> 50
    ok(ani[2] === 100 && ani[3] === 90 && ani[4] === 100, "nilai Ani terisi per CPMK", JSON.stringify(ani));
    ok(budi[2] === 50 && budi[3] === 5 && budi[4] === 5 && absen[3] === 5 && absen[2] === 5, "nilai 0/absen diisi 5", JSON.stringify([budi, absen]));
    ok(ani[1] === 90 && ani[5] === 70, "Kehadiran dan kolom terkunci tidak berubah");
    // J = (0.5*90 + 0.5*100 + 2*95 + 2*70)/5 = 85 -> A
    ok(ani[6] === 85 && ani[7] === "A" && r.prot === true && String(r.formula).startsWith("=ROUND"), "rumus, nilai akhir, huruf, proteksi utuh", JSON.stringify(r));
    // dasar nilai "poin": skor 1000 dari 2 soal -> 1000 / 2000 x 100 = 50
    await h.selectOption('.skmode[data-k="Quiz|CPMK0002"]', "poin"); await h.waitForTimeout(300);
    const p2 = (await h.locator("#skPreview tr").allInnerTexts())[1];
    ok(/100\s+90\s+50/.test(p2) && (await h.textContent("#skMsg")).includes("(dari poin)"), "pilihan dasar nilai poin per kolom", p2);
    await h.locator('.skmap[data-k="Quiz|CPMK0002"]').nth(0).check(); await h.waitForTimeout(300);
    const p3 = (await h.locator("#skPreview tr").allInnerTexts())[2]; // Budi: K1 skor 1000/2 soal -> 50, K2 tidak ikut -> 0, rata-rata 25 (dasar benar: 5)
    ok(/50\s+5\s+25/.test(p3), "centang baru mengikuti dasar nilai kolom", p3);
    await ctx.close();
  }
}

/* ---------- 7. Jumlah soal tampil + rotasi ---------- */
if (run(7)) {
console.log("7. Jumlah soal tampil dan rotasi");

  const ctx = await browser.newContext(); const h = await hostPage(ctx);
  const six = Array.from({ length: 6 }, (_, i) => `Pernyataan nomor ${i + 1}.;${i % 2 ? "B" : "S"}`).join("\n");
  await h.click("#btnNew"); await h.fill("#title", "Rotasi 6"); await h.fill("#paste", six); await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  await h.fill("#nPick", "2"); await h.dispatchEvent("#nPick", "change"); await h.setChecked("#rotate", true);
  const usedCount = () => h.evaluate(() => { const t = JSON.parse(sessionStorage.getItem("kuislive_demo_tree") || "{}"); const b = Object.values(t.bank || {}).find((q) => q.title === "Rotasi 6"); return b && b.used ? Object.keys(b.used).length : 0; });
  const seen = new Set(); let total = "";
  await play(h, "Rotasi 6"); await h.click("#btnLobbyBack"); await h.waitForTimeout(200);
  ok((await usedCount()) === 0, "Batal di lobi tidak menghabiskan soal");
  for (let s = 1; s <= 4; s++) {
    const pin = await play(h, "Rotasi 6"); await h.waitForTimeout(200);
    total = await h.textContent("#lobbyTitle");
    const P = await join(ctx, pin, "Peserta Rotasi", "242040100050"); await h.waitForTimeout(300);
    await h.click("#btnStart"); await h.waitForTimeout(300); await P.close();
    const u = await usedCount();
    if (s === 1) ok(total.includes("2 dari 6 soal") && total.includes("2 belum pernah keluar"), "lobi menyebut 2 dari 6 soal", total);
    if (s <= 3) ok(u === s * 2, `sesi ${s}: ${s * 2} soal sudah keluar (tanpa ulangan)`, String(u));
    else ok(u === 2, "sesi 4: putaran baru setelah semua soal keluar", String(u));
    await h.reload(); await h.waitForTimeout(800); await h.click("#btnDiscard"); await h.waitForTimeout(300);
  }
  await h.fill("#nPick", ""); await h.dispatchEvent("#nPick", "change");
  await play(h, "Rotasi 6"); ok(!(await h.textContent("#lobbyTitle")).includes("dari 6"), "kosong = semua soal", await h.textContent("#lobbyTitle"));
  await ctx.close();
}

/* ---------- 8. Lanjut otomatis ---------- */
if (run(8)) {
console.log("8. Lanjut otomatis (kuis live)");

  const ctx = await browser.newContext(); const h = await hostPage(ctx);
  await h.click("#btnNew"); await h.fill("#title", "Otomatis"); await h.fill("#paste", "Pernyataan satu.;B\nPernyataan dua.;S"); await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  await h.selectOption("#auto", "5");
  const pin = await play(h, "Otomatis", { limit: 5 });
  ok((await h.textContent("#lobbyTitle")).includes("lanjut otomatis 5 detik"), "lobi menyebut lanjut otomatis");
  const P = await join(ctx, pin, "Peserta Otomatis", "242040100060"); await h.waitForTimeout(300);
  await h.click("#btnStart"); await P.waitForSelector("#p-q:not(.hidden)");
  await P.click('.pbtn[data-i="0"]'); await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 10000 });
  ok(/\(\d\)/.test(await h.textContent("#btnToRace")), "hitung mundur tampil di tombol", await h.textContent("#btnToRace"));
  await h.locator("#s-reveal .autoPause").click(); await h.waitForTimeout(6500);
  ok(await h.isVisible("#s-reveal"), "jeda menahan layar kunci");
  await h.locator("#s-reveal .autoPause").click();
  await h.waitForSelector("#s-race:not(.hidden)", { timeout: 8000 });
  await P.waitForSelector("#p-q:not(.hidden)", { timeout: 9000 });
  ok(await h.isVisible("#s-question"), "soal berikutnya muncul tanpa klik");
  await P.click('.pbtn[data-i="1"]');
  await h.waitForSelector("#s-end:not(.hidden)", { timeout: 20000 });
  ok((await h.locator("#final").innerText()).includes("Peserta Otomatis"), "sampai hasil akhir tanpa klik");
  await ctx.close();
}

/* ---------- 9. Tugas mandiri ---------- */
if (run(9)) {
console.log("9. Tugas mandiri (Latihan/Ujian lewat link)");

  const ctx = await browser.newContext(); const h = await hostPage(ctx);
  await h.click("#btnNew"); await h.fill("#title", "Tugas Uji"); await h.fill("#qCourse", "Uji Tugas");
  await h.fill("#paste", Array.from({ length: 4 }, (_, i) => `Pernyataan tugas ${i + 1}.;B;Karena memang benar.${i === 0 ? ";20" : ""}`).join("\n"));
  await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  { // waktu per soal di form tugas berlaku untuk semua soal kecuali kolom waktu file dicentang
    await tab(h, "bank"); await h.locator("#bankBody tr", { hasText: "Tugas Uji" }).locator("[data-act=task]").click();
    ok(await h.isVisible("#tkFileTimeBox") && !(await h.isChecked("#tkFileTime")), "form tugas: pilihan kolom waktu file tampil, bawaan mati");
    await h.selectOption("#tkLimit", "10"); await h.fill("#tkN", "3"); await h.click("#tkCreate"); await h.waitForTimeout(300);
    const lims = await h.evaluate(() => { const t = JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).tasks; const last = Object.values(t).sort((a, b) => b.meta.created - a.meta.created)[0]; return Object.values(last.qs).map((q) => q.lim); });
    ok(lims.every((x) => x === 10), "tugas: waktu per soal 10 detik berlaku untuk semua soal (kolom waktu file diabaikan)", JSON.stringify(lims));
  }
  const mkTask = async (modeV) => {
    await tab(h, "bank"); await h.locator("#bankBody tr", { hasText: "Tugas Uji" }).locator("[data-act=task]").click();
    await h.selectOption("#tkMode", modeV); await h.fill("#tkN", "3"); if (modeV === "ujian") await h.setChecked("#tkReveal", true);
    await h.click("#tkCreate"); await h.waitForTimeout(300);
    const m = (await h.textContent("#tkMsg")).match(/https?:\S+/); return m ? m[0] : "";
  };
  const student = async (url, name, nim, picks) => {
    const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push("tugas: " + e.message));
    await p.goto(url); await p.waitForTimeout(400);
    await p.fill("#nameIn", name); await p.fill("#nimIn", nim); await p.click("#btnJoin"); await p.waitForTimeout(400);
    for (const c of picks) {
      await p.waitForSelector("#t-ready:not(.hidden)", { timeout: 5000 }); await p.click("#btnOpen");
      await p.waitForSelector("#t-q:not(.hidden)"); await p.click(`#qBtns [data-c="${c}"]`); await p.waitForTimeout(300);
      if (await p.isVisible("#t-fb")) await p.click("#btnNextQ");
    }
    await p.waitForSelector("#t-done:not(.hidden)", { timeout: 5000 }).catch(() => {});
    return p;
  };
  const lat = await mkTask("latihan");
  ok(lat.includes("tugas.html?t="), "tugas dibuat, link tersedia", lat);
  let p = await ctx.newPage(); await p.goto(lat); await p.waitForTimeout(400);
  await p.fill("#nameIn", "Ani Latihan"); await p.fill("#nimIn", "242040100070"); await p.click("#btnJoin");
  await p.click("#btnOpen"); await p.waitForSelector("#t-q:not(.hidden)");
  ok((await p.textContent("#qText")).includes("Pernyataan tugas"), "soal tampil di HP setelah dibuka");
  await p.click('#qBtns [data-c="1"]'); await p.waitForSelector("#t-fb:not(.hidden)");
  ok((await p.textContent("#fbText")).includes("Kurang tepat") && (await p.textContent("#fbExpl")).includes("memang benar"), "latihan: kunci + pembahasan setelah menjawab");
  await p.reload(); await p.waitForTimeout(500);
  ok(await p.isVisible("#t-ready") && (await p.textContent("#readyNum")).includes("Soal 2"), "muat ulang melanjutkan ke soal berikutnya");
  await p.click("#btnOpen"); await p.click('#qBtns [data-c="0"]'); await p.waitForTimeout(300); await p.click("#btnNextQ");
  await p.click("#btnOpen"); await p.click('#qBtns [data-c="0"]'); await p.waitForTimeout(300); await p.click("#btnNextQ");
  await p.waitForSelector("#t-done:not(.hidden)");
  ok((await p.textContent("#doneHead")).trim() === "67", "latihan: nilai langsung (2 dari 3)", await p.textContent("#doneHead"));
  const dup = await ctx.newPage(); await dup.goto(lat); await dup.waitForTimeout(400);
  await dup.fill("#nameIn", "Ani Palsu"); await dup.fill("#nimIn", "242040100070"); await dup.click("#btnJoin"); await dup.waitForTimeout(400);
  ok((await dup.textContent("#joinMsg")).includes("sudah dipakai"), "NIM yang sama ditolak");

  const uj = await mkTask("ujian");
  const s1 = await student(uj, "Budi Ujian", "242040100071", [0, 1, 0]);
  ok((await s1.textContent("#doneText")).includes("Nilai keluar setelah deadline"), "ujian: tanpa kunci, nilai setelah deadline");
  const code = ((await s1.textContent("#doneCode")).match(/[A-Z2-9]{8}/) || [""])[0];
  ok(code.length === 8, "kode cek nilai tampil", code);
  const tidU = uj.match(/t=([^&]+)/)[1];
  await h.evaluate((t) => window.kuisDemoDb.set(`tasks/${t}/meta/deadline`, Date.now() - 1000), tidU); await h.waitForTimeout(1200);
  ok((await h.locator("#tkList").innerText()).includes("Dinilai"), "dinilai otomatis setelah deadline");
  ok(await h.evaluate(() => Object.values(JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).rekap || {}).some((r) => r.title === "Ujian: Tugas Uji" && r.rows[0].nilai === 67)), "nilai ujian masuk rekap");
  await s1.reload(); await s1.waitForTimeout(800);
  ok((await s1.textContent("#doneHead")).trim() === "67" && (await s1.textContent("#doneCode")).includes("Kunci"), "mahasiswa melihat nilai + pembahasan setelah deadline");
  const other = await ctx.newPage(); // "perangkat lain": tab baru (uid baru) tanpa kode tersimpan
  await other.goto(uj); await other.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("kuislive_task_")).forEach((k) => localStorage.removeItem(k)));
  await other.reload(); await other.waitForTimeout(600);
  ok(await other.isVisible("#t-check"), "perangkat lain diminta kode cek nilai");
  await other.fill("#codeIn", code); await other.click("#btnCheck"); await other.waitForTimeout(400);
  ok((await other.textContent("#doneHead")).trim() === "67", "nilai terlihat dengan kode cek nilai");
  await ctx.close();
}

/* ---------- 10. Pilihan ganda lebih dari satu jawaban ---------- */
if (run(10)) {
console.log("10. PG lebih dari satu jawaban");

  const p0 = await browser.newPage(); await p0.goto(B + "index.html?demo=1");
  const u = await p0.evaluate(async () => {
    const c = await import("./common.js?test");
    const [q] = c.parseQuestions("Pilih;a;b;c;d;A, C;x");
    const errs = []; for (const t of ["P;a;b;;;AB;x", "P;a;b;c;;ABC;x", "P;a;b;c;d;AE;x"]) { try { c.parseQuestions(t); errs.push(""); } catch (e) { errs.push(e.message); } }
    const bias = c.lengthBias(c.parseQuestions(Array.from({ length: 6 }, () => "Q;jawaban panjang sekali satu;b;jawaban panjang sekali dua;c;AC").join("\n")));
    return { key: q.correct, f: [5, 1, 7, 3, 4, 0].map((m) => c.answerFrac(q, m)), lab: c.answerLabel(q, 7), kl: c.keyLabel(q),
      kf: c.keyFrac(5, { c: 5, multi: true }, 4), kf2: c.keyFrac(1, { c: 5, multi: true }, 4), errs, bias: bias.warn };
  });
  ok(JSON.stringify(u.key) === "[0,2]" && u.kl === "AC", "kunci AC / 'A, C' terbaca sebagai dua jawaban", JSON.stringify(u));
  ok(JSON.stringify(u.f) === "[1,0.5,0.5,0,0.5,0]", "nilai sebagian: (kunci terpilih - pengecoh terpilih) / jumlah kunci", JSON.stringify(u.f));
  ok(u.lab === "ABC" && u.kf === 1 && u.kf2 === 0.5, "label jawaban dan nilai versi tugas");
  ok(/minimal 3 opsi/.test(u.errs[0]) && /semua opsi/.test(u.errs[1]) && /format/.test(u.errs[2]), "kunci tidak valid ditolak", JSON.stringify(u.errs));
  ok(u.bias === true, "peringatan bila kunci selalu opsi-opsi terpanjang");
  await p0.close();

  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  await h.click("#btnNew"); await h.fill("#title", "Multi Uji"); await h.fill("#qCourse", "Uji Multi");
  await h.fill("#paste", "Sifat hash (bisa lebih dari satu);Tahan tabrakan;Dapat dibalik;Efek longsoran;Panjang berubah;AC;x\nSoal tunggal;a;b;c;d;B;y");
  await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  const pin = await play(h, "Multi Uji");
  const A = await join(ctx, pin, "Ani Multi", "242040100081"), Bm = await join(ctx, pin, "Budi Multi", "242040100082"), C = await join(ctx, pin, "Cici Multi", "242040100083");
  await A.waitForTimeout(300);
  const rules = await A.textContent("#rulesBox");
  ok(await A.isVisible("#rulesBox") && /lebih dari satu jawaban \(1 soal\)/.test(rules) && /satu jawaban \(1 soal\)/.test(rules) && /500-1000 poin/.test(rules), "lobi HP: jenis soal + cara penilaian", rules);
  await h.click("#btnStart"); await h.waitForSelector("#s-question:not(.hidden)");
  ok(!(await A.isVisible("#rulesBox")), "keterangan disembunyikan saat soal berjalan");
  ok(await h.isVisible("#qMulti"), "proyektor: keterangan jawaban bisa lebih dari satu");
  await A.waitForSelector("#p-q:not(.hidden)");
  ok(await A.isVisible("#pMulti") && await A.locator("#pSend").count() === 0 && /Belum ada pilihan/.test(await A.textContent("#pSaved")), "HP: tanpa tombol Kirim, status pilihan tampil");
  const pick = async (p, is) => { await p.waitForSelector("#p-q:not(.hidden)"); for (const i of is) await p.click(`.pbtn[data-i="${i}"]`); };
  await pick(A, [0, 1, 1, 2]); await pick(Bm, [0]); await pick(C, [0, 1]); await h.waitForTimeout(300); // A membatalkan B
  const live = await h.evaluate((p) => window.kuisDemoDb.get(`games/${p}/answers/q0`), pin);
  ok(Object.values(live).map((x) => x.c).sort().join() === "1,3,5" && await h.isVisible("#s-question") && /Tersimpan: A, C/.test(await A.textContent("#pSaved")), "multi: tiap klik tersimpan, soal tidak tertutup walau semua sudah memilih", JSON.stringify(live));
  await A.reload(); await A.waitForTimeout(300); await A.click("#btnJoin"); await A.waitForSelector("#pBtns .picked");
  ok((await A.locator("#pBtns .picked").evaluateAll((b) => b.map((x) => x.dataset.i).join())) === "0,2", "HP dimuat ulang: pilihan multi bertahan");
  await C.click('.pbtn[data-i="0"]'); await C.click('.pbtn[data-i="1"]'); await h.waitForTimeout(250);
  ok((await h.textContent("#nAns")).trim() === "2" && /Belum ada pilihan/.test(await C.textContent("#pSaved")), "semua pilihan dibatalkan = belum menjawab");
  await pick(C, [0, 1]);
  await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 15000 });
  ok(await h.locator("#rOpts .opt:not(.dim)").count() === 2, "layar kunci menandai dua kunci");
  await Bm.waitForSelector("#p-res:not(.hidden)");
  ok((await Bm.textContent("#resHead")).includes("Sebagian") && Number((await Bm.textContent("#resPts")).replace("+", "")) > 0, "HP: sebagian benar dapat poin sebagian");
  ok((await C.textContent("#resHead")).includes("Salah"), "HP: kunci + pengecoh seimbang = salah");
  await next(h);
  await A.waitForSelector("#p-q:not(.hidden)");
  ok(!(await h.isVisible("#qMulti")) && !(await A.isVisible("#pSaved")), "soal satu jawaban kembali normal");
  await answerAll(h, [[A, 1], [Bm, 1], [C, 0]]); await next(h);
  await h.waitForSelector("#s-end:not(.hidden)");
  const [dl] = await Promise.all([h.waitForEvent("download"), h.click("#btnCsv")]);
  const csv = await readDl(dl);
  ok(/"Budi Multi \/ 242040100082";"\d+";"1,5";"75";"0,5";"1";"A";"B"/.test(csv), "CSV: benar 1,5, nilai 75, S1 0,5, jawaban A", csv);
  ok(/"Ani Multi[^\n]*"AC";"B"/.test(csv) && /"KUNCI".*"AC";"B"/.test(csv), "CSV: jawaban dan kunci AC");
  await h.click("#btnAnalysis");
  const an = await h.locator("#anTable tr").nth(1).innerText();
  ok(/AC/.test(an) && /A:3/.test(an) && /D:0/.test(an), "analisis butir: sebaran per huruf untuk soal multi", an);

  // tugas mandiri (Latihan) dengan soal lebih dari satu jawaban
  await h.click("#btnHome").catch(() => {}); await h.goto(B + "host.html?demo=1"); await h.waitForTimeout(400);
  if (await h.isVisible("#btnDiscard")) await h.click("#btnDiscard");
  if (await h.isVisible("#btnLogin")) { await h.click("#btnLogin"); await h.waitForTimeout(300); }
  await tab(h, "bank"); await h.locator("#bankBody tr", { hasText: "Multi Uji" }).locator("[data-act=task]").click();
  await h.selectOption("#tkMode", "latihan"); await h.fill("#tkN", "2");
  await h.click("#tkCreate"); await h.waitForTimeout(300);
  const url = ((await h.textContent("#tkMsg")).match(/https?:\S+/) || [""])[0];
  const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push("tugas multi: " + e.message));
  await p.goto(url); await p.waitForTimeout(400);
  const tr = await p.locator("#t-join details.rules").textContent();
  ok(/yang bisa muncul/.test(tr) && /÷ 2 soal/.test(tr) && /Latihan/.test(tr) && /A\+C\+B = 0,5/.test(tr), "tugas: jenis soal + cara penilaian sebelum mulai", tr);
  await p.fill("#nameIn", "Dina Multi"); await p.fill("#nimIn", "242040100084"); await p.click("#btnJoin");
  for (let k = 0; k < 2; k++) {
    await p.waitForSelector("#t-ready:not(.hidden)"); await p.click("#btnOpen"); await p.waitForSelector("#t-q:not(.hidden)");
    if (await p.isVisible("#qSend")) { // draf tersimpan tiap klik, bertahan saat dimuat ulang, terkunci sendiri saat waktu habis
      const T = new URL(url).searchParams.get("t"), ans = async () => Object.values(Object.values(await h.evaluate((k) => window.kuisDemoDb.get(k), `tasks/${T}/answers`)).at(-1)).find((x) => x.c === 1);
      await p.click('#qBtns [data-c="0"]'); await p.waitForTimeout(400);
      ok((await ans()).draft === true && await p.isVisible("#t-q"), "tugas multi: pilihan tersimpan sebagai draf, soal tetap terbuka");
      await p.reload(); await p.waitForSelector("#qBtns .picked");
      ok(await p.locator("#qBtns .picked").getAttribute("data-c") === "0" && await p.isEnabled("#qSend"), "tugas multi dimuat ulang: pilihan bertahan");
      const at = (await ans()).at; await p.evaluate(() => { const d = Date.now; Date.now = () => d() + 600000; });
      await p.waitForSelector("#t-fb:not(.hidden)"); const f = await ans();
      ok(!f.draft && f.at === at, "tugas multi: terkunci sendiri saat waktu habis, waktu jawab = perubahan terakhir", JSON.stringify(f));
      await p.evaluate(() => { const d = Date.now; Date.now = () => d() - 600000; });
    }
    else await p.click('#qBtns [data-c="1"]');
    await p.waitForSelector("#t-fb:not(.hidden)");
    if (k === 0 || (await p.textContent("#fbText")).includes("Sebagian")) var fb = await p.textContent("#fbText");
    await p.click("#btnNextQ");
  }
  await p.waitForSelector("#t-done:not(.hidden)");
  ok(/Sebagian benar/.test(fb) && /Tahan tabrakan \+ Efek longsoran/.test(fb), "tugas: umpan balik sebagian benar + kunci ganda", fb);
  ok((await p.textContent("#doneHead")).trim() === "75", "tugas: nilai sebagian (1,5 dari 2 = 75)", await p.textContent("#doneHead"));
  await ctx.close();
}

/* ---------- 11. Benar/Salah + alasan ---------- */
if (run(11)) {
console.log("11. B/S + alasan");

  const p0 = await browser.newPage(); await p0.goto(B + "index.html?demo=1");
  const u = await p0.evaluate(async () => {
    const c = await import("./common.js?test");
    const qs = c.parseQuestions("P1.;S;alasan satu;alasan dua;alasan tiga;alasan empat;C;x;20\nQ;Benar;Salah;c;d;A;y\nR.;B;ra;rb;;;B;z");
    let bad = ""; try { c.parseQuestions("P.;S;ra;rb;;;D;x"); } catch (e) { bad = e.message; }
    const q = qs[0];
    return { kinds: qs.map((x) => (x.tfr ? "tfr" : x.tf ? "tf" : "mc")), key: c.keyLabel(q), time: q.time,
      f: [6, 2, 5, 0].map((m) => c.answerFrac(q, m)), lab: c.answerLabel(q, 2), bad,
      rules: c.rulesHtml(c.kindsOf(qs), { live: true }) };
  });
  ok(u.kinds.join() === "tfr,mc,tfr" && u.time === 20, "format B/S + alasan dikenali (PG berisi opsi 'Benar' tetap PG)", JSON.stringify(u.kinds));
  ok(u.key === "S-C" && JSON.stringify(u.f) === "[1,0,0,0]" && u.lab === "B-C", "nilai penuh hanya bila B/S dan alasan tepat", JSON.stringify(u));
  ok(/kunci alasan/.test(u.bad), "kunci alasan tanpa teks alasan ditolak", u.bad);
  ok(/Benar\/Salah \+ alasan<\/b> \(2 soal\)/.test(u.rules) && /gugur/.test(u.rules), "panel aturan menjelaskan B/S + alasan");
  await p0.close();

  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  await h.click("#btnNew"); await h.fill("#title", "Alasan Uji"); await h.fill("#qCourse", "Uji Alasan");
  await h.fill("#paste", "Kontrak pintar dapat diubah kapan saja.;S;Kode immutable;Admin pegang kunci;Validator menolak;Disimpan di server;A;x");
  await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  await h.setChecked("#showOnPhone", true);
  const pin = await play(h, "Alasan Uji", { limit: 5 });
  const A = await join(ctx, pin, "Ani Alasan", "242040100091"), Bq = await join(ctx, pin, "Budi Alasan", "242040100092"), C = await join(ctx, pin, "Cici Alasan", "242040100093"), D = await join(ctx, pin, "Dodi Alasan", "242040100095");
  await h.click("#btnStart"); await h.waitForSelector("#s-question:not(.hidden)");
  ok(/Langkah 1/.test(await h.textContent("#qMulti")) && await h.locator("#qOpts .opt").count() === 2 && /BENAR[\s\S]*SALAH/.test(await h.textContent("#qOpts")) && !/immutable/.test(await h.textContent("#qOpts")), "proyektor langkah 1: BENAR/SALAH tampil, alasan belum");
  const tf = async (p, t) => { await p.waitForSelector("#p-q:not(.hidden) .tfb"); await p.click(`.tfb[data-t="${t}"]`); };
  await tf(A, 1); await tf(Bq, 1); await tf(C, 0); // D tidak memilih
  ok(await A.isDisabled('.tfb[data-t="0"]') && await A.isDisabled('.tfb[data-t="1"]') && /SALAH \(terkunci\)/.test(await A.textContent("#pMulti")), "HP langkah 1: BENAR/SALAH terkunci begitu diklik");
  ok(await A.locator("#pBtns [data-i]").count() === 0 && !(await A.isVisible("#pSaved")), "HP langkah 1: hanya BENAR/SALAH");
  ok(await A.locator(".tfb.picked").count() === 1 && await A.locator(".tfb.picked").getAttribute("data-t") === "1", "HP langkah 1: tombol yang dipilih tersorot (juga saat tulisan sendiri langsung memicu gambar ulang)");
  const st1 = await h.evaluate((p) => window.kuisDemoDb.get(`games/${p}/state`), pin);
  ok(st1.step === 1 && !st1.options, "langkah 1: teks alasan belum dikirim ke HP", JSON.stringify(st1));
  const tfs = await h.evaluate((p) => window.kuisDemoDb.get(`games/${p}/tf/q0`), pin);
  ok(st1.tfLock === true && Object.values(tfs).sort().join() === "0,1,1" && (await h.textContent("#nAns")).trim() === "3", "pilihan B/S tersimpan di server; layar dosen menghitung yang sudah memilih", JSON.stringify(tfs));
  await A.reload(); await A.waitForTimeout(300); await A.click("#btnJoin"); await A.waitForSelector("#p-q:not(.hidden) .tfb");
  ok(await A.locator(".tfb.picked").getAttribute("data-t") === "1", "HP dimuat ulang: pilihan langkah 1 bertahan");
  // tanpa klik: langkah 2 terbuka sendiri saat waktu langkah 1 habis
  await A.waitForSelector('#pBtns [data-i="0"]', { timeout: 9000 });
  ok(/Langkah 2/.test(await h.textContent("#qMulti")) && await h.locator("#qOpts .opt").count() === 4 && await h.locator("#qOpts .tfchip").count() === 2 && await A.locator(".tfb").count() === 0 && /SALAH/.test(await A.textContent("#pTf .on")), "langkah 2 terbuka sendiri: alasan tampil, B/S terkunci tetap terlihat di proyektor dan HP");
  ok(/SALAH/.test(await A.textContent("#pMulti")) && Number(await A.textContent("#pCount")) >= 3 && /Kode immutable/.test(await A.textContent("#pBtns")), "HP langkah 2: pilihan B/S, waktu penuh lagi, teks alasan tampil");
  await D.waitForSelector('#pBtns [data-i="0"]');
  ok(await D.isDisabled('#pBtns [data-i="0"]') && /tidak dipilih/.test(await D.textContent("#pMulti")), "HP: tanpa B/S di langkah 1, alasan tidak bisa dipilih");
  await A.click('.pbtn[data-i="0"]'); await Bq.click('.pbtn[data-i="1"]'); await C.click('.pbtn[data-i="0"]');
  await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 15000 });
  ok(/SALAH, alasan/.test(await h.textContent("#rText")) && await h.locator("#rOpts .opt:not(.dim)").count() === 1, "layar kunci: SALAH + alasan A");
  await A.waitForSelector("#p-res:not(.hidden)"); await Bq.waitForSelector("#p-res:not(.hidden)");
  ok((await A.textContent("#resHead")).includes("Benar"), "HP: B/S dan alasan tepat = benar");
  const pts = Number((await A.textContent("#resPts")).replace("+", ""));
  ok(pts > 750, "poin kecepatan dihitung sejak alasan tampil", String(pts));
  ok((await Bq.textContent("#resHead")).includes("alasan salah") && (await Bq.textContent("#resPts")).trim() === "+0", "HP: B/S tepat tetapi alasan salah = gugur", await Bq.textContent("#resHead"));
  await next(h); await h.waitForSelector("#s-end:not(.hidden)");
  const [dl] = await Promise.all([h.waitForEvent("download"), h.click("#btnCsv")]);
  const csv = await readDl(dl);
  ok(/"Budi Alasan[^\n]*"S-B"/.test(csv) && /"KUNCI".*"S-A"/.test(csv), "CSV: jawaban S-B dan kunci S-A");
  await h.click("#btnAnalysis");
  const an = await h.locator("#anTable tr").nth(1).innerText();
  ok(/1 peserta tepat B\/S tetapi alasan salah/.test(an) && /Salah:2/.test(an) && /Benar:1/.test(an), "analisis: hitung B/S tepat tetapi alasan salah", an);

  // tugas mandiri (Latihan)
  await h.goto(B + "host.html?demo=1"); await h.waitForTimeout(400);
  if (await h.isVisible("#btnDiscard")) await h.click("#btnDiscard");
  if (await h.isVisible("#btnLogin")) { await h.click("#btnLogin"); await h.waitForTimeout(300); }
  await tab(h, "bank"); await h.locator("#bankBody tr", { hasText: "Alasan Uji" }).locator("[data-act=task]").click();
  await h.selectOption("#tkMode", "latihan"); await h.fill("#tkN", "1");
  await h.click("#tkCreate"); await h.waitForTimeout(300);
  const url = ((await h.textContent("#tkMsg")).match(/https?:\S+/) || [""])[0];
  const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push("tugas alasan: " + e.message));
  await p.goto(url); await p.waitForTimeout(400);
  ok(/Benar\/Salah \+ alasan/.test(await p.locator("#t-join details.rules").textContent()), "tugas: panel aturan menyebut B/S + alasan");
  await p.fill("#nameIn", "Dina Alasan"); await p.fill("#nimIn", "242040100094"); await p.click("#btnJoin");
  await p.waitForSelector("#t-ready:not(.hidden)"); await p.click("#btnOpen"); await p.waitForSelector("#t-q:not(.hidden)");
  ok(await p.locator("#qBtns .tfb").count() === 2 && await p.locator("#qBtns [data-c]").count() === 0 && !(await p.isVisible("#qSend")), "tugas langkah 1: hanya BENAR/SALAH, tanpa tombol Lanjut");
  const lims = await h.evaluate(async (t) => [await window.kuisDemoDb.get(`tasks/${t}/qs/0/lim`), await window.kuisDemoDb.get(`tasks/${t}/meta/limit`)], new URL(url).searchParams.get("t"));
  ok(lims[1] > 0 && lims[0] === 2 * lims[1] && Number(await p.textContent("#qCount")) > lims[1], "tugas: waktu dua kali untuk dua langkah", JSON.stringify(lims));
  const T = new URL(url).searchParams.get("t"), dbGet = (x) => h.evaluate((k) => window.kuisDemoDb.get(k), `tasks/${T}/${x}`);
  const q0 = await dbGet("qs/0");
  ok(q0.lock === true && !q0.options && Object.values(await dbGet("rs/0"))[0] === "Kode immutable", "tugas: teks alasan terpisah dari soal", JSON.stringify(q0));
  await p.click('#qBtns .tfb[data-t="1"]'); await p.waitForSelector("#qBtns [data-c]");
  ok(Object.values(Object.values(await dbGet("tf"))[0])[0] === 1, "tugas: B/S terkunci di server begitu diklik");
  ok(await p.locator("#qBtns .tfb").count() === 0 && await p.locator("#qBtns [data-c]").count() === 4, "tugas langkah 2: hanya alasan, B/S terkunci");
  await p.reload(); await p.waitForSelector("#qBtns [data-c]");
  ok(/SALAH/.test(await p.textContent("#qMulti")), "tugas dimuat ulang: B/S tetap terkunci");
  const wrong = await p.locator("#qBtns [data-c]").evaluateAll((bs) => bs.find((b) => !b.textContent.includes("immutable")).dataset.c);
  await p.click(`#qBtns [data-c="${wrong}"]`);
  await p.waitForSelector("#t-fb:not(.hidden)");
  const fb = await p.textContent("#fbText");
  ok(/alasannya salah/.test(fb) && /SALAH, alasan: Kode immutable/.test(fb), "tugas: umpan balik gugur + kunci", fb);
  await p.click("#btnNextQ"); await p.waitForSelector("#t-done:not(.hidden)");
  ok((await p.textContent("#doneHead")).trim() === "0", "tugas: nilai 0 bila alasan salah");
  // tugas yang dibuat sebelum penguncian server (options di qs, tanpa lock) tetap bisa dikerjakan
  await h.evaluate(async (t) => { const d = window.kuisDemoDb, o = await d.get(`tasks/${t}/rs/0`); await d.update(`tasks/${t}/qs/0`, { options: o, lock: null }); await d.set(`tasks/${t}/rs`, null); }, T);
  const o = await ctx.newPage(); o.on("pageerror", (e) => errors.push("tugas lama: " + e.message)); await o.goto(url); await o.waitForTimeout(400);
  await o.fill("#nameIn", "Eka Alasan"); await o.fill("#nimIn", "242040100096"); await o.click("#btnJoin"); await o.waitForSelector("#t-ready:not(.hidden)"); await o.click("#btnOpen");
  await o.waitForSelector("#qBtns .tfb"); await o.click('#qBtns .tfb[data-t="1"]'); await o.waitForSelector("#qBtns [data-c]");
  await o.locator("#qBtns [data-c]", { hasText: "immutable" }).click(); await o.waitForSelector("#t-fb:not(.hidden)"); await o.click("#btnNextQ"); await o.waitForSelector("#t-done:not(.hidden)");
  ok((await o.textContent("#doneHead")).trim() === "100", "tugas lama tanpa penguncian server tetap berjalan");
  await ctx.close();
}

/* ---------- 12. Perbaikan audit: keamanan, rekap otomatis, akhiri kuis, daftar peserta, tugas, panduan ---------- */
if (run(12)) {
console.log("12. Perbaikan audit");

  const R = JSON.parse(readFileSync(pjoin(ROOT, "database.rules.json"), "utf8")).rules;
  ok(!R.games.$pin.scores[".read"] && /auth.uid === \$uid/.test(R.games.$pin.scores.$uid[".read"]), "rules: skor hanya terbaca pemiliknya dan dosen");
  ok(!R.games.$pin.nims[".read"] && R.games.$pin.nims.$nim[".read"], "rules: daftar NIM sesi tidak bisa dibaca sekaligus");
  ok(/604800000/.test(R.games.$pin[".write"]) && R.roster, "rules: hapus sesi > 7 hari oleh dosen, node daftar peserta");

  const ctx = await browser.newContext({ acceptDownloads: true }); const h = await hostPage(ctx);
  // sesi lama dibersihkan saat layar dosen dibuka
  await h.evaluate(() => window.kuisDemoDb.set("games/111111", { host: "x", created: Date.now() - 8 * 864e5, title: "lama" }));
  await h.evaluate(() => window.kuisDemoDb.set("games/222222", { host: "x", created: Date.now() - 864e5, title: "baru" }));
  await h.reload(); await h.waitForTimeout(800);
  const g = await h.evaluate(() => Object.keys(JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).games || {}));
  ok(!g.includes("111111") && g.includes("222222"), "sesi > 7 hari terhapus otomatis, sesi baru tetap", JSON.stringify(g));
  ok(await h.isChecked("#requireNim"), "Wajib isi NIM kembali menyala setelah layar dosen dibuka ulang");
  ok(await h.isVisible("#homeTabs") && !(await h.isVisible("#rekapPanel")), "beranda dosen memakai tab");

  // daftar peserta dari CSV
  await tab(h, "rekap"); await h.click("#roPanel summary"); await h.fill("#roCourse", "Uji Audit"); await h.dispatchEvent("#roCourse", "input");
  const RO = await fx("roster.csv", "NIM;Nama\n242040100101;Ani Resmi\n242040100102;Budi Resmi\n242040100103;Cici Resmi\n");
  await h.setInputFiles("#roFile", RO); await h.waitForTimeout(400);
  ok((await h.textContent("#roMsg")).includes("3 mahasiswa"), "impor daftar peserta (CSV NIM;Nama)", await h.textContent("#roMsg"));

  await tab(h, "bank");
  await h.click("#btnNew"); await h.fill("#title", "Audit Kuis"); await h.fill("#qCourse", "Uji Audit");
  await h.fill("#paste", Array.from({ length: 8 }, () => "Induk transaksi elektronik;UU Keuangan;UU Transaksi Elektronik;UU Dagang;UU Data;B").join("\n"));
  await h.click("#btnGuess");
  ok(/⚠ Kesamaan kata/.test(await h.textContent("#setupMsg")), "tombol Uji tebakan menampilkan tabel simulasi");
  await h.fill("#paste", "Satu.;B\nDua.;S\nTiga.;B");
  await h.click("#btnSave"); await h.waitForTimeout(200); await h.click("#btnCancel");
  await h.selectOption("#limit", "30");
  const pin = await play(h, "Audit Kuis", { limit: 30 });
  const A = await join(ctx, pin, "Ani Audit", "242040100101"), X = await join(ctx, pin, "Xena Luar", "242040100199");
  await h.waitForTimeout(300);
  ok((await h.locator("#chips .chip.warn").count()) === 1 && (await h.locator("#chips .chip.warn").innerText()).includes("Xena"), "lobi: ⚠ untuk NIM di luar daftar peserta");
  await h.click("#btnStart"); await h.waitForSelector("#s-question:not(.hidden)");
  await A.waitForSelector("#p-q:not(.hidden)"); await A.click('.pbtn[data-i="0"]');
  await h.click("#btnCloseQ"); await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 5000 });
  ok(true, "Tutup soal sekarang menutup soal sebelum waktu habis");
  await h.locator("#s-reveal .endEarly").click();
  await h.waitForSelector("#s-end:not(.hidden)"); await h.waitForTimeout(500);
  const rk = await h.evaluate(() => Object.values(JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).rekap || {}).filter((r) => r.title === "Audit Kuis"));
  ok(rk.length === 1 && rk[0].nQ === 1 && rk[0].course === "Uji Audit", "akhiri kuis di soal 1: rekap tersimpan otomatis dari 1 soal", JSON.stringify(rk.map((r) => [r.nQ, r.course])));
  ok((await h.textContent("#saveMsg")).includes("otomatis"), "pesan rekap tersimpan otomatis");
  await h.click("#btnSaveRekap"); await h.waitForTimeout(300);
  ok(await h.evaluate(() => Object.values(JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).rekap || {}).filter((r) => r.title === "Audit Kuis").length) === 1, "simpan ulang tidak membuat rekap ganda");
  ok(await h.evaluate(() => { const b = Object.values(JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).bank || {}).find((x) => x.title === "Audit Kuis"); return !!(b && b.stats && Object.keys(b.stats).length === 1); }), "statistik butir tersimpan di bank soal");

  await h.click("#btnHome"); await h.waitForTimeout(300);
  await tab(h, "rekap"); await h.selectOption("#rkCourse", "Uji Audit"); await h.waitForTimeout(200);
  const mat = await h.locator("#rkMatrix").innerText();
  ok(/belum pernah ikut/.test(mat) && /Cici Resmi/.test(mat) && /tidak terdaftar/.test(mat), "rekap: peserta yang belum ikut dan NIM tidak terdaftar", mat);
  // NIM salah ketik digabung ke baris daftar peserta yang belum pernah ikut
  const rowOf = (t) => h.locator("#rkMatrix tr", { hasText: t }).locator(".rksel");
  await rowOf("Xena Luar").check(); await rowOf("Cici Resmi").check(); await h.click("#rkMerge"); await h.waitForTimeout(400);
  const matM = await h.locator("#rkMatrix").innerText();
  ok(!/tidak terdaftar/.test(matM) && /Cici Resmi \(digabung\)/.test(matM) && !/Cici Resmi \(belum pernah ikut\)/.test(matM), "rekap: baris NIM tidak terdaftar bisa digabung ke peserta terdaftar yang belum pernah ikut", matM);
  await rowOf("Cici Resmi").check(); await h.click("#rkSplit"); await h.waitForTimeout(400);
  await rowOf("Xena Luar").check(); await h.click("#rkDel"); await h.waitForTimeout(200);
  ok(/Ya, hapus/.test(await h.textContent("#rkDel")) && /Xena Luar/.test(await h.locator("#rkMatrix").innerText()), "hapus mahasiswa: klik pertama hanya meminta konfirmasi");
  await h.click("#rkDel"); await h.waitForTimeout(400);
  ok(!/Xena Luar/.test(await h.locator("#rkMatrix").innerText()) && /Ani Resmi/.test(await h.locator("#rkMatrix").innerText()), "hapus mahasiswa: nilai di rekap terhapus, baris lain tetap", await h.textContent("#rkInfo"));

  // kelompok tetap dari daftar mata kuliah: pembagi = anggota terdaftar
  await h.evaluate(() => { document.querySelector("#roPanel").open = true; });
  await h.fill("#roCourse", "Uji Audit"); await h.dispatchEvent("#roCourse", "input");
  const TL = await fx("kelompok.csv", "NIM;Nama;Kelompok\n242040100101;Ani Resmi;1\n242040100102;Budi Resmi;Kelompok 1\n242040100103;Cici Resmi;2\n");
  await h.setInputFiles("#roTeamFile", TL); await h.waitForTimeout(400);
  ok((await h.textContent("#roMsg")).includes("3 mahasiswa dalam 2 kelompok"), "impor daftar kelompok (NIM;Nama;Kelompok)", await h.textContent("#roMsg"));
  ok((await h.textContent("#roSummary")).includes("2 kelompok"), "ringkasan daftar peserta menyebut jumlah kelompok");
  const pinL = await play(h, "Audit Kuis", { teams: "list", limit: 30 });
  const AL = await join(ctx, pinL, "Ani Audit", "242040100101"), CL = await join(ctx, pinL, "Cici Audit", "242040100103");
  const XL = await join(ctx, pinL, "Xena Luar", "242040100999");
  await AL.waitForTimeout(500);
  ok(/tidak ada di daftar peserta/.test(await XL.textContent("#myData")) && !/tidak ada di daftar/.test(await AL.textContent("#myData")), "HP live: peringatan NIM tidak terdaftar hanya untuk NIM di luar daftar", await XL.textContent("#myData"));
  ok(!(await AL.isVisible("#teamPick button")) && (await AL.textContent("#myData")).includes("Kelompok 1"), "HP: kelompok dari daftar dosen, tanpa memilih", await AL.textContent("#myData"));
  ok(/daftar dosen/.test(await AL.textContent("#rulesBody")) && /anggota terdaftar/.test(await AL.textContent("#rulesBody")), "HP: aturan kelompok menyebut daftar dan pembagi anggota terdaftar");
  ok((await h.textContent("#chips")).includes("1/2 hadir"), "lobi: kehadiran per kelompok dari daftar", await h.textContent("#chips"));
  await h.click("#btnStart"); await h.waitForSelector("#s-question:not(.hidden)");
  await AL.waitForSelector("#p-q:not(.hidden)"); await AL.click('.pbtn[data-i="0"]');
  await h.click("#btnCloseQ"); await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 5000 }); await h.waitForTimeout(300);
  const snapL = await h.evaluate(() => JSON.parse(localStorage.getItem("kuislive_session")));
  const aniL = Object.values(snapL.res).find((r) => r.name.startsWith("Ani"));
  ok(aniL.score > 0 && snapL.T[1].score === Math.round(aniL.score / 2) && snapL.T[2].score === 0, "nilai kelompok dibagi anggota terdaftar (Budi tidak hadir = 0)", JSON.stringify([aniL.score, snapL.T]));
  await h.locator("#s-reveal .endEarly").click(); await h.waitForSelector("#s-end:not(.hidden)");
  await h.click("#btnHome"); await h.waitForTimeout(300);

  // tugas: lepas NIM + ubah deadline
  await tab(h, "bank"); await h.locator("#bankBody tr", { hasText: "Audit Kuis" }).locator("[data-act=task]").click();
  await h.selectOption("#tkMode", "ujian"); await h.fill("#tkN", "1"); await h.click("#tkCreate"); await h.waitForTimeout(300);
  ok(await h.isVisible("#tkPanel"), "setelah membuat tugas, tab Tugas terbuka");
  const url = ((await h.textContent("#tkMsg")).match(/https?:\S+/) || [""])[0], tid = url.match(/t=([^&]+)/)[1];
  const thief = await ctx.newPage(); await thief.goto(url); await thief.waitForTimeout(400);
  await thief.fill("#nameIn", "Iseng Saja"); await thief.fill("#nimIn", "242040100102"); await thief.click("#btnJoin"); await thief.waitForTimeout(400);
  await h.locator("#tkList [data-tk=res]").first().click(); await h.waitForTimeout(200);
  await h.fill("#tkRelNim", "242040100102"); await h.click("#tkRelease"); await h.waitForTimeout(400);
  ok((await h.textContent("#tkResMsg")).includes("dilepas"), "dosen melepas NIM yang diklaim orang lain");
  const real = await ctx.newPage(); await real.goto(url); await real.waitForTimeout(400);
  await real.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("kuislive_task_")).forEach((k) => localStorage.removeItem(k)));
  await real.reload(); await real.waitForTimeout(400);
  await real.fill("#nameIn", "Budi Resmi"); await real.fill("#nimIn", "242040100102"); await real.click("#btnJoin"); await real.waitForTimeout(500);
  ok(await real.isVisible("#t-ready"), "pemilik NIM bisa mulai setelah dilepas", await real.textContent("#joinMsg"));
  const newDl = await h.evaluate(() => { const d = new Date(Date.now() + 3 * 864e5); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; });
  await h.fill("#tkNewDl", newDl); await h.click("#tkSaveDl"); await h.waitForTimeout(300);
  ok((await h.textContent("#tkResMsg")).includes("Deadline diubah"), "dosen mengubah deadline tugas");
  ok(/belum mengerjakan: 2 dari 3/i.test(await h.locator("#tkRes").innerText()), "hasil tugas: daftar peserta yang belum mengerjakan", await h.locator("#tkRes").innerText());

  // tugas: NIM tidak terdaftar diperingatkan (klik Masuk sekali lagi untuk lanjut)
  const odd = await ctx.newPage(); await odd.goto(url); await odd.waitForTimeout(400);
  await odd.fill("#nameIn", "Salah Ketik"); await odd.fill("#nimIn", "2420401001010"); await odd.click("#btnJoin"); await odd.waitForTimeout(400);
  ok(/tidak ada di daftar peserta/.test(await odd.textContent("#joinMsg")) && !(await odd.isVisible("#t-ready")), "tugas: peringatan NIM tidak terdaftar", await odd.textContent("#joinMsg"));
  await odd.click("#btnJoin"); await odd.waitForTimeout(500);
  ok(await odd.isVisible("#t-ready"), "tugas: setelah peringatan, klik Masuk lagi tetap bisa lanjut");
  // tugas Latihan, hanya NIM terdaftar, tanpa centang rekap
  await tab(h, "bank"); await h.locator("#bankBody tr", { hasText: "Audit Kuis" }).locator("[data-act=task]").click();
  ok(/Jumlah soal \(kuis live\)/.test(await h.textContent("#sessionSettings")) && /tidak berlaku untuk tugas/.test(await h.textContent("#tkForm")), "label jumlah soal live vs tugas jelas");
  await h.selectOption("#tkMode", "latihan"); await h.fill("#tkTitle", "Tugas Daftar"); await h.fill("#tkN", "1"); await h.check("#tkOnly");
  ok(/3 mahasiswa.*ditolak/.test(await h.textContent("#tkOnlyInfo")), "formulir tugas: info daftar peserta", await h.textContent("#tkOnlyInfo"));
  ok(!(await h.isChecked("#tkToRekap")), "Latihan: masuk rekap bawaan tidak dicentang");
  await h.click("#tkCreate"); await h.waitForTimeout(300);
  const url2 = ((await h.textContent("#tkMsg")).match(/https?:\S+/) || [""])[0], tid2 = url2.match(/t=([^&]+)/)[1];
  const o2 = await ctx.newPage(); await o2.goto(url2); await o2.waitForTimeout(400);
  await o2.fill("#nameIn", "Orang Luar"); await o2.fill("#nimIn", "242040100999"); await o2.click("#btnJoin"); await o2.waitForTimeout(300); await o2.click("#btnJoin"); await o2.waitForTimeout(300);
  ok(/tidak ada di daftar peserta/.test(await o2.textContent("#joinMsg")) && !(await o2.isVisible("#t-ready")), "tugas hanya NIM terdaftar: NIM luar ditolak", await o2.textContent("#joinMsg"));
  await o2.fill("#nameIn", "Ani Resmi"); await o2.fill("#nimIn", "242040100101"); await o2.click("#btnJoin"); await o2.waitForTimeout(500);
  ok(await o2.isVisible("#t-ready"), "tugas hanya NIM terdaftar: NIM terdaftar bisa masuk", await o2.textContent("#joinMsg"));
  // tambah mahasiswa tanpa file: tersimpan, kelompok tetap, dan langsung diterima di tugas yang masih dibuka
  const treeOf = () => h.evaluate(() => JSON.parse(sessionStorage.getItem("kuislive_demo_tree")));
  const addMhs = async (c, nim, name) => { await h.fill("#roCourse", c); await h.fill("#roNim", nim); await h.fill("#roName", name); await h.click("#roAdd"); await h.waitForTimeout(300); return h.textContent("#roMsg"); };
  await tab(h, "rekap"); await h.evaluate(() => { document.querySelector("#roPanel").open = true; });
  const before = (await treeOf()).roster["uji audit"];
  ok(/8-15 digit/.test(await addMhs("Uji Audit", "2420", "Orang Luar")) && /angka/.test(await addMhs("Uji Audit", "242040100999", "Orang 2")) && /atas nama Ani Resmi/.test(await addMhs("Uji Audit", "242040100101", "Nama Lain")), "tambah mahasiswa: NIM salah, nama berangka, dan NIM yang sudah ada ditolak");
  ok(/sekali lagi/.test(await addMhs("Uji Salah Ketik", "242040100999", "Orang Luar")) && !(await treeOf()).roster["uji salah ketik"], "tambah mahasiswa: mata kuliah tanpa daftar minta konfirmasi");
  const mAdd = await addMhs("Uji Audit", "2420 4010 0999", "Orang  Luar"), after = await treeOf(), roA = after.roster["uji audit"];
  ok(/ditambahkan.*4 mahasiswa/.test(mAdd) && roA.rows["242040100999"] === "Orang Luar" && Object.keys(roA.rows).length === 4 && JSON.stringify(roA.teams) === JSON.stringify(before.teams), "tambah mahasiswa tanpa file, daftar dan kelompok lama tetap", mAdd);
  ok(after.tasks[tid2].allow["242040100999"] === true && Object.keys(after.tasks[tid2].allow).length === 4, "daftar NIM tugas langsung ikut diperbarui");
  const o3 = await ctx.newPage(); await o3.goto(url2); await o3.waitForTimeout(400);
  await o3.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("kuislive_task_")).forEach((k) => localStorage.removeItem(k)));
  await o3.evaluate(() => sessionStorage.clear()); await o3.reload(); await o3.waitForTimeout(400);
  await o3.fill("#nameIn", "Orang Luar"); await o3.fill("#nimIn", "242040100999"); await o3.click("#btnJoin"); await o3.waitForTimeout(500);
  ok(await o3.isVisible("#t-ready"), "mahasiswa yang baru ditambahkan bisa mengerjakan tugas hanya NIM terdaftar", await o3.textContent("#joinMsg"));
  // kembalikan daftar seperti semula untuk skenario berikutnya
  await h.evaluate(() => window.kuisDemoDb.set("roster/uji audit/rows/242040100999", null)); await h.waitForTimeout(200);
  // daftar peserta belum termuat: allow tidak boleh terhapus
  ok(await h.evaluate(async () => {
    const src = await (await fetch("host.js")).text(), v = src.match(/tasks\.js\?v=\d+/)[0];
    const { initTasks } = await import("./" + v); const T = JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).tasks; const w = [];
    let ready = false; const db = { serverOffset: () => 0, on: (p, cb) => { cb(T); return () => {}; }, get: async () => null, set: async () => {}, update: async (p, o) => { w.push(o); } };
    const t = initTasks(db, {}, { bank: () => ({}), demo: true, roster: () => (ready ? { 242040100101: "Ani Resmi" } : null), rosterReady: () => ready });
    t.setAllowed(true); const n0 = w.length; ready = true; t.syncRoster(); return n0 === 0 && w.length > 0 && w.every((o) => o.allow && o.allow["242040100101"]);
  }), "daftar peserta belum termuat: daftar NIM tugas tidak terhapus, lalu tersinkron setelah termuat");
  await h.reload(); await h.waitForTimeout(800); await tab(h, "tugas");
  // lupa centang rekap: tombol Masukkan ke rekap setelah deadline
  await h.evaluate((t) => window.kuisDemoDb.set(`tasks/${t}/meta/deadline`, Date.now() - 1000), tid2); await h.waitForTimeout(1200);
  await h.locator(`#tkList [data-tk=res][data-id="${tid2}"]`).click(); await h.waitForTimeout(200);
  await h.click("#tkToRk"); await h.waitForTimeout(500);
  ok(await h.evaluate(() => Object.values(JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).rekap || {}).some((r) => r.title === "Latihan: Tugas Daftar" && r.course === "Uji Audit")), "tombol Masukkan ke rekap setelah hasil keluar", await h.textContent("#tkResMsg"));
  const [dT] = await Promise.all([h.waitForEvent("download"), h.click("#tkCsv")]);
  const tcsv = readFileSync(await dT.path(), "utf8");
  ok(/hasil-tugas-Tugas_Daftar/.test(dT.suggestedFilename()) && /"S1"/.test(tcsv) && /"W1"/.test(tcsv) && /Ani Resmi/.test(tcsv) && /Budi Resmi.*belum mengerjakan/.test(tcsv), "unduh hasil tugas (CSV) dengan nilai per soal dan yang belum mengerjakan", tcsv.slice(0, 300));

  // daftar peserta tampil walau belum ada kuis; gabung / ganti nama mata kuliah
  await tab(h, "rekap"); await h.evaluate(() => { document.querySelector("#roPanel").open = true; });
  await h.fill("#roCourse", "Uji Daftar Saja"); await h.dispatchEvent("#roCourse", "input");
  await h.setInputFiles("#roFile", await fx("roster2.csv", "NIM;Nama\n242040100201;Dedi Daftar\n242040100202;Euis Daftar\n")); await h.waitForTimeout(400);
  await h.selectOption("#rkCourse", "Uji Daftar Saja"); await h.waitForTimeout(200);
  ok(await h.isVisible("#rkMatrix") && /Euis Daftar/.test(await h.locator("#rkMatrix").innerText()) && !(await h.isVisible("#rkSessWrap")), "rekap: daftar peserta tampil walau belum ada hasil kuis", await h.textContent("#rkInfo"));
  await h.fill("#roCourse", "Uji Daftar Saja"); await h.dispatchEvent("#roCourse", "input");
  await h.setInputFiles("#roFile", [await fx("kelas-a.csv", "NIM;Nama\n242040100203;Fajar Daftar\n"), await fx("kelas-b.xlsx.csv", "NIM;Nama\n242040100204;Gita Daftar\n242040100201;Dedi Daftar\n")]); await h.waitForTimeout(500);
  ok(/4 mahasiswa \(2 baru ditambahkan\)/.test(await h.textContent("#roMsg")), "impor daftar peserta dari beberapa file sekaligus, ditambahkan ke daftar lama", await h.textContent("#roMsg"));
  await h.uncheck("#roAppend"); await h.setInputFiles("#roFile", await fx("kelas-c.csv", "NIM;Nama\n242040100201;Dedi Daftar\n242040100202;Euis Daftar\n")); await h.waitForTimeout(400);
  ok(/: 2 mahasiswa\./.test(await h.textContent("#roMsg")), "tanpa centang Tambahkan, daftar diganti", await h.textContent("#roMsg")); await h.check("#roAppend");
  await h.selectOption("#rkCourse", "Uji Daftar Saja"); await h.waitForTimeout(200);
  await h.locator("#rkMatrix tr", { hasText: "Euis Daftar" }).locator(".rksel").check(); await h.click("#rkDel"); await h.click("#rkDel"); await h.waitForTimeout(400);
  ok(await h.evaluate(() => { const r = JSON.parse(sessionStorage.getItem("kuislive_demo_tree")).roster["uji daftar saja"]; return Object.keys(r.rows).join() === "242040100201"; }), "hapus mahasiswa dari daftar peserta");
  await h.selectOption("#rkCourse", "Uji Audit"); await h.waitForTimeout(200);
  await h.click("#mcBox summary"); await h.fill("#mcTo", "Uji Audit A1"); await h.dispatchEvent("#mcTo", "input");
  await h.click("#mcGo"); await h.waitForTimeout(300);
  ok(/rekap kuis.*bank soal.*2 tugas.*3 mahasiswa/.test(await h.textContent("#mcMsg")), "gabung mata kuliah: pratinjau jumlah data", await h.textContent("#mcMsg"));
  await h.click("#mcGo"); await h.waitForTimeout(500);
  const T2 = await h.evaluate(() => JSON.parse(sessionStorage.getItem("kuislive_demo_tree")));
  const okMove = Object.values(T2.rekap).every((r) => r.course !== "Uji Audit") && Object.values(T2.rekap).some((r) => r.course === "Uji Audit A1")
    && Object.values(T2.bank).some((b) => b.course === "Uji Audit A1") && T2.tasks[tid].meta.course === "Uji Audit A1"
    && !T2.roster["uji audit"] && Object.keys(T2.roster["uji audit a1"].rows).length === 3 && Object.keys(T2.roster["uji audit a1"].teams).length === 3;
  ok(okMove && (await h.inputValue("#rkCourse")) === "Uji Audit A1", "gabung mata kuliah: rekap, bank, tugas, daftar peserta + kelompok pindah", await h.textContent("#mcMsg"));
  ok(/Cici Resmi/.test(await h.locator("#rkMatrix").innerText()), "rekap mata kuliah baru memuat daftar peserta lama");
  // unduh semua kelas: satu xlsx, satu sheet per mata kuliah
  const [dAll] = await Promise.all([h.waitForEvent("download"), h.click("#rkAll")]);
  const xp = pjoin(T, "semua.xlsx"); await dAll.saveAs(xp);
  const info = JSON.parse(execFileSync("python3", ["-c", "import openpyxl,json,sys;wb=openpyxl.load_workbook(sys.argv[1]);print(json.dumps({'s':wb.sheetnames,'h':[c.value for c in wb['Uji Audit A1'][1]],'r':[[c.value for c in r] for r in wb['Uji Audit A1'].iter_rows(min_row=2)]}))", xp]).toString());
  ok(info.s.includes("Uji Audit A1") && info.s.includes("Uji Daftar Saja") && info.s.length >= 2 && info.h[1] === "Nama" && info.r.some((r) => r[1] === "Cici Resmi" && r[2] === "242040100103"),
    "unduh semua kelas: satu file Excel, sheet per mata kuliah, NIM sebagai teks", JSON.stringify(info).slice(0, 400));

  const pg = await ctx.newPage(); await pg.goto(B + "panduan.html");
  ok((await pg.locator("h2").count()) >= 3 && (await pg.textContent("body")).includes("Lepas NIM"), "halaman panduan tersedia");
  ok(await A.evaluate(() => getComputedStyle(document.querySelector("#pSaved")).position === "sticky"), "status pilihan menempel di bawah layar HP");
  await ctx.close();
}

await browser.close(); server.close();
if (errors.length) { fail += errors.length; console.log("Galat JavaScript di halaman:\n  " + errors.join("\n  ")); }
console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
