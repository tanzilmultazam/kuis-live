// Uji antarmuka dwibahasa (mode demo, data fiktif).  node tests/i18n.mjs   [SHOT=folder untuk menyimpan tangkapan layar]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join as pjoin, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const ROOT = pjoin(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = await import("playwright")); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
  try { const p = new URL(req.url, "http://x").pathname; const b = await readFile(pjoin(ROOT, p)); res.writeHead(200, { "content-type": TYPES[extname(p)] || "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const B = `http://localhost:${server.address().port}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, name, extra = "") => { if (c) { pass++; console.log("  ✔", name); } else { fail++; console.log("  ✖", name, extra); } };
const browser = await chromium.launch();
const shot = async (p, n) => { if (process.env.SHOT) await p.screenshot({ path: pjoin(process.env.SHOT, n + ".png") }); };
const readDl = async (d) => readFileSync(await d.path(), "utf8").replace(/^\uFEFF/, "");
const tree = (h) => h.evaluate(() => JSON.parse(sessionStorage.getItem("kuislive_demo_tree")));

// Kata Indonesia yang tidak boleh tersisa di layar Inggris (isi soal uji sengaja ditulis dalam bahasa Inggris)
const ID = /\b(yang|dan|soal|tidak|belum|sudah|mahasiswa|dosen|kelompok|nilai|jawaban|jawab|benar|salah|kunci|detik|peringkat|poin|peserta|kuis(?! live)|tugas|unduh|hapus|simpan|masuk|keluar|mata kuliah|daftar|untuk|dari|dengan|alasan|kirim|rekap|bila|semua|lihat|waktu|acak|kosong|lanjut|sesi|nama|anda|pilih|dibuka|dinilai|ikut|selesai|kesukaran|daya beda)\b/i;
const clean = async (p, name) => {
  const t = await p.evaluate(() => {
    const out = [document.title, document.body.innerText];
    document.querySelectorAll("[title],[placeholder]").forEach((e) => { if (e.closest(".langswitch")) return; out.push(e.title, e.placeholder || ""); });
    return out.join("\n");
  });
  const bad = t.split("\n").filter((l) => ID.test(l.replace(/dosen@demo\.lokal|https?:\S+/g, "")));
  ok(!bad.length, `tidak ada sisa teks Indonesia: ${name}`, JSON.stringify(bad.slice(0, 8)));
};

/* ---------- 1. Kelengkapan kamus ---------- */
console.log("1. Kelengkapan kamus");
// Ambil semua tx("...") dan tx`...` dari kode, lalu jalankan lewat tx() asli dalam mode Inggris.
function calls(src) {
  const out = [];
  const tpl = (i) => { // i = setelah backtick pembuka; hasil: [potongan statis, posisi setelah backtick penutup]
    const parts = [""];
    for (; src[i] !== "`"; i++) {
      if (src[i] === "\\") parts[parts.length - 1] += src[i] + src[++i];
      else if (src[i] === "$" && src[i + 1] === "{") {
        let d = 1; i += 2;
        for (; d; i++) { const c = src[i]; if (c === "{") d++; else if (c === "}") d--; else if (c === "`") i = tpl(i + 1)[1] - 1; else if (c === '"' || c === "'") { while (src[++i] !== c) if (src[i] === "\\") i++; } }
        i--; parts.push("");
      } else parts[parts.length - 1] += src[i];
    }
    return [parts, i + 1];
  };
  for (const m of src.matchAll(/\btx(`|\((["'])((?:\\.|(?!\2).)*)\2\))/g)) out.push(m[1] === "`" ? tpl(m.index + 3)[0] : [m[3]]);
  return out.map((a) => a.map((s) => s.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1")));
}
{
  const p = await browser.newPage(); await p.goto(B + "index.html?demo=1&lang=en");
  const all = ["common", "host", "player", "tugas", "tasks", "rekap", "siakad"].flatMap((f) => calls(readFileSync(pjoin(ROOT, f + ".js"), "utf8")));
  const miss = await p.evaluate(async (all) => { const m = await import("./i18n.js?v=4"); m.missing.clear(); for (const s of all) m.tx(s.length > 1 ? s : s[0], ...s.slice(1).map(() => "x")); return [...m.missing]; }, all);
  ok(all.length > 400 && !miss.length, `semua ${all.length} teks di kode punya terjemahan`, JSON.stringify(miss));
  const V = JSON.parse(JSON.stringify(await p.evaluate(async () => { const m = await import("./en.js?v=4"); return m.EN; })));
  const ph = (s) => [...s.matchAll(/\{\d\}/g)].map((x) => x[0]).sort().join();
  ok(Object.entries(V).every(([k, v]) => ph(k) === ph(v)), "tempat nilai {0}, {1} sama di kedua bahasa");
  for (const f of ["index.html", "tugas.html", "host.html"]) {
    await p.goto(B + f + "?demo=1&lang=en"); await p.waitForTimeout(500);
    const mm = await p.evaluate(async () => [...(await import("./i18n.js?v=4")).missing]);
    ok(!mm.length, `HTML ${f} lengkap`, JSON.stringify(mm));
  }
  await p.close();
}

// Contoh CSV di prompt AI harus terbaca aplikasi: empat jenis soal, 10 detik, sesuai batas kata yang diminta prompt itu sendiri
for (const lang of ["id", "en"]) {
  const p = await browser.newPage(); await p.goto(B + "index.html?demo=1&lang=" + lang);
  const r = await p.evaluate(async () => {
    const c = await import("./common.js?v=22"), qs = c.parseQuestions(c.PROMPT.match(/```csv\n([\s\S]*?)```/)[1]), n = (s) => s.split(/\s+/).length;
    return { k: c.kindsOf(qs), t: qs.every((q) => q.time === 10), len: qs.every((q) => n(q.text) <= 15 && q.options.every((o) => n(o) <= 5)), bahasa: c.PROMPT.slice(0, 7) };
  });
  ok(JSON.stringify(r.k) === '{"tf":1,"mc":1,"multi":1,"tfr":1}' && r.t && r.len && r.bahasa === (lang === "id" ? "# Tugas" : "# Task:"), `contoh di prompt AI (${lang}): empat jenis soal, 10 detik`, JSON.stringify(r));
  await p.close();
}

/* ---------- 2. Bawaan dan pilihan bahasa ---------- */
console.log("2. Bawaan Indonesia dan tombol ID | EN");
{
  const ctx = await browser.newContext({ locale: "en-US" }), p = await ctx.newPage(), reqs = []; p.on("request", (r) => reqs.push(r.url()));
  await p.goto(B + "index.html?demo=1"); await p.waitForSelector(".langswitch");
  ok((await p.textContent("#btnJoin")) === "Masuk" && !reqs.some((u) => u.includes("en.js")), "tanpa pilihan: Indonesia, kamus Inggris tidak dimuat");
  ok(await p.evaluate(async () => { const c = await import("./common.js?v=22"), t = c.rulesHtml({ multi: true }); return /Setiap pilihan salah menghapus satu pilihan benar/.test(t) && !/tidak menguntungkan/.test(t) && Math.abs(c.keyFrac(15, { c: 7, multi: true }, 4) - 2 / 3) < 1e-9; }), "aturan PG multi sesuai rumus (3 kunci dari 4 opsi, pilih semua = 0,67)");
  await p.click('[data-lang="en"]'); await p.waitForFunction(() => document.querySelector("#btnJoin")?.textContent === "Join");
  ok((await p.getAttribute("html", "lang")) === "en" && (await p.getAttribute('a[href*="#mahasiswa"]', "href")) === "guide.html#mahasiswa", "tombol EN: antarmuka dan panduan Inggris");
  await clean(p, "masuk mahasiswa");
  await p.goto(B + "index.html?demo=1"); await p.waitForSelector(".langswitch");
  ok((await p.textContent("#btnJoin")) === "Join", "pilihan diingat di perangkat");
  await p.goto(B + "index.html?demo=1&lang=id"); await p.waitForSelector(".langswitch");
  ok((await p.textContent("#btnJoin")) === "Masuk", "lang=id di alamat menang atas pilihan tersimpan");
  await p.goto(B + "guide.html"); await clean(p, "panduan Inggris"); await ctx.close();
}

/* ---------- 3. Kuis live berbahasa Inggris ---------- */
console.log("3. Kuis live dalam bahasa Inggris");
const QUIZ = `statement;A;B;C;D;key;explanation;time
Hashing encrypts the transaction.;F;Hashing protects integrity.
Which law recognises electronic evidence?;The Trade Act;The Electronic Information Act;The Banking Act;The Company Act;B;Article 5.;20 seconds
Pick the hash properties.;Collision resistant;Reversible;Avalanche effect;Variable length;A and C;Both hold.
A deployed contract can be changed at any time.;F;Code is immutable;Developers hold a key;Nodes reject it;It is on a server;A;Bytecode is fixed.`;
let csvEN = "";
{
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1300, height: 900 } }), h = await ctx.newPage();
  h.on("pageerror", (e) => errors.push("host: " + e.message)); const dlg = []; h.on("dialog", (d) => { dlg.push(d.message()); d.accept(d.type() === "prompt" ? "DELETE" : undefined); });
  await h.goto(B + "host.html?demo=1&lang=en"); await h.click("#btnLogin"); await h.waitForTimeout(300);
  await h.click("#btnNew"); await h.fill("#title", "Hash Basics"); await h.fill("#qCourse", "Cyber Law"); await h.fill("#paste", QUIZ);
  await h.click("#btnSave"); await h.waitForTimeout(200);
  ok(/Saved: 4 \(True\/False 1, Single-answer MCQ 1, Multiple-answer MCQ 1, T\/F \+ reason 1\) questions/.test(await h.textContent("#setupMsg")), "soal Inggris (T/F, 'A and C', '20 seconds') terbaca", await h.textContent("#setupMsg"));
  await h.click("#btnGuess"); ok(/questions appear to be in English/.test(await h.textContent("#setupMsg")), "uji tebakan menyebut batasnya untuk soal Inggris");
  await shot(h, "host-bank"); await clean(h, "bank soal + editor");
  for (const t of ["tugas", "rekap"]) { await h.evaluate((x) => window.kuisSetTab(x), t); await h.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true))); await clean(h, "tab " + t); }
  await h.evaluate(() => window.kuisSetTab("bank")); await h.click("#btnCancel");
  for (const id of ["shuffleQ", "shuffleOpt"]) await h.setChecked("#" + id, false);
  await h.locator("#bankBody [data-act=play]").click(); await h.waitForTimeout(400);
  ok((await h.textContent("#joinUrl")).endsWith("&lang=en"), "link/QR membawa bahasa Inggris");
  const pin = (await h.textContent("#pin")).trim(), P = [];
  for (const [n, id] of [["Ani Lestari", "242040100001"], ["Budi Santoso", "242040100002"]]) {
    const c = await ctx.newPage(); await c.setViewportSize({ width: 390, height: 800 }); c.on("pageerror", (e) => errors.push(n + ": " + e.message));
    await c.goto(B + `index.html?demo=1&pin=${pin}&lang=en`); await c.waitForTimeout(300); await c.fill("#nameIn", n); await c.fill("#nimIn", id); await c.click("#btnJoin"); await c.waitForTimeout(300); P.push(c);
  }
  const [a, b] = P;
  ok(!/no benefit|pointless|not beneficial/i.test(await a.textContent("#rulesBody")) && /cancels out one correct option/.test(await a.textContent("#rulesBody")), "aturan PG multi Inggris tidak mengklaim 'memilih semua tidak menguntungkan'");
  await shot(h, "host-lobby"); await shot(a, "phone-lobby"); await clean(h, "lobi dosen"); await clean(a, "lobi mahasiswa");
  await h.click("#btnStart");
  const T = (x) => `.pbtn[data-t="${x}"]`, I = (x) => `.pbtn[data-i="${x}"]`;
  const plan = [[[I(1)], [I(0)]], [[I(1)], [I(0)]], [[I(0), I(2)], [I(0)]], [[T(1), I(0)], [T(1), I(1)]]];
  for (const [k, both] of plan.entries()) {
    for (const [c, sels] of [[a, both[0]], [b, both[1]]]) {
      await c.waitForFunction((n) => document.querySelector("#pNum").textContent === `Question ${n}/4` && !document.querySelector("#p-q").classList.contains("hidden"), k + 1);
      if (c === a) { await shot(a, "phone-q" + (k + 1)); await shot(h, "host-q" + (k + 1)); await clean(a, `HP soal ${k + 1}`); await clean(h, `proyektor soal ${k + 1}`); }
      if (c === a && k === 0) { ok(/TRUE[\s\S]*FALSE/.test(await a.innerText("#pBtns")) && /True[\s\S]*False/.test(await h.innerText("#qOpts")), "tombol dan opsi TRUE/FALSE"); ok((await tree(h)).games[pin].state.labels.join() === "BENAR,SALAH", "label di basis data tetap bentuk Indonesia"); }
      if (k === 3) { await c.click(sels[0]); continue; } // B/S + alasan: alasan dipilih di langkah 2
      for (const s of sels) await c.click(s); if (k > 1) await c.click("#pSend");
    }
    if (k === 3) {
      await h.click("#btnCloseQ"); for (const c of [a, b]) await c.waitForSelector("#pBtns [data-i]");
      await shot(a, "phone-q4b"); await shot(h, "host-q4b"); await clean(a, "HP soal 4 langkah 2"); await clean(h, "proyektor soal 4 langkah 2");
      ok(/Step 2 of 2: you chose FALSE/.test(await a.textContent("#pMulti")), "langkah 2 dalam bahasa Inggris");
      await a.click(both[0][1]); await b.click(both[1][1]);
    }
    await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 20000 }); await h.waitForTimeout(200);
    await shot(h, "host-reveal" + (k + 1)); await clean(h, `kunci soal ${k + 1}`); await clean(a, `hasil HP ${k + 1}`); await clean(b, `hasil HP ${k + 1} (keliru)`);
    if (k === 3) ok(/T\/F right, reason wrong/.test(await b.textContent("#resHead")), "alasan salah dijelaskan dalam bahasa Inggris");
    await h.click("#btnToRace"); if (!k) { await h.waitForTimeout(1600); await shot(h, "host-race"); } await clean(h, "pacuan"); await h.click("#btnNext");
  }
  await h.waitForSelector("#s-end:not(.hidden)"); await h.waitForTimeout(300); await h.click("#btnAnalysis"); await clean(h, "hasil akhir + analisis butir"); await clean(a, "akhir HP");
  await h.setViewportSize({ width: 1300, height: 1500 }); await shot(h, "host-end"); await shot(a, "phone-end");
  const [d] = await Promise.all([h.waitForEvent("download"), h.click("#btnCsv")]); csvEN = await readDl(d);
  ok(csvEN.startsWith('"Rank";"Name/Student ID";"Score";"Number correct";"Grade 0-100"') && /"";"KEY".*"F";"B";"AC";"F-A"/.test(csvEN) && /"F";"B";"AC";"F-A"/.test(csvEN.split("\r\n")[1]), "CSV hasil Inggris", csvEN);
  const rk = Object.values((await tree(h)).rekap)[0]; ok(rk.course === "Cyber Law" && rk.rows[0].nilai === 100, "nilai tersimpan ke rekap");
  await h.click("#btnHome"); await h.evaluate(() => window.kuisSetTab("rekap")); await h.waitForTimeout(200); await clean(h, "tabel rekap");

  // mahasiswa Indonesia di sesi yang sama bahasa dosennya Inggris, dan sebaliknya: data sama, tampilan mengikuti perangkat
  await h.evaluate(() => window.kuisSetTab("bank")); await h.locator("#bankBody [data-act=play]").click(); await h.waitForTimeout(300);
  const pin2 = (await h.textContent("#pin")).trim(), m = await ctx.newPage(); await m.goto(B + `index.html?demo=1&pin=${pin2}&lang=id`); await m.waitForTimeout(300);
  await m.fill("#nameIn", "Cici"); await m.fill("#nimIn", "242040100003"); await m.click("#btnJoin"); await m.waitForTimeout(300); await h.click("#btnStart");
  await m.waitForSelector("#p-q:not(.hidden)"); ok(/BENAR[\s\S]*SALAH/.test(await m.innerText("#pBtns")), "HP berbahasa Indonesia di sesi dosen berbahasa Inggris"); await m.click(I(1));
  await h.waitForSelector("#s-reveal:not(.hidden)", { timeout: 20000 }); await h.click("#s-reveal .endEarly"); await h.waitForSelector("#s-end:not(.hidden)"); await h.click("#btnHome"); await h.waitForTimeout(300);

  /* ---------- 4. Tugas mandiri ---------- */
  console.log("4. Tugas mandiri dalam bahasa Inggris");
  for (const modeV of ["latihan", "ujian"]) {
    await h.evaluate(() => window.kuisSetTab("bank")); await h.locator("#bankBody [data-act=task]").click(); await h.selectOption("#tkMode", modeV); await clean(h, "formulir tugas " + modeV);
    await h.click("#tkCreate"); await h.waitForTimeout(300); const url = (await h.textContent("#tkMsg")).match(/https?:\S+/)[0];
    ok(/&lang=en$/.test(url), "link tugas membawa bahasa");
    const s = await ctx.newPage(); await s.setViewportSize({ width: 390, height: 800 }); s.on("pageerror", (e) => errors.push("tugas: " + e.message)); await s.goto(url); await s.waitForTimeout(400); await clean(s, "masuk tugas " + modeV);
    await s.fill("#nameIn", "Ani Lestari"); await s.fill("#nimIn", modeV === "ujian" ? "242040100011" : "242040100010"); await s.click("#btnJoin");
    for (let k = 0; k < 4; k++) {
      await s.waitForSelector("#t-ready:not(.hidden)"); if (!k) await clean(s, "layar buka soal"); await s.click("#btnOpen"); await s.waitForSelector("#t-q:not(.hidden)"); await clean(s, "soal tugas");
      if (await s.isVisible("#qBtns .tfb")) { await s.click("#qBtns .tb1"); await s.click("#qSend"); } await s.click('#qBtns [data-c="1"]'); if (await s.isVisible("#qSend")) await s.click("#qSend"); await s.waitForTimeout(300);
      if (modeV === "latihan") { await clean(s, "umpan balik"); await s.click("#btnNextQ"); }
    }
    await s.waitForSelector("#t-done:not(.hidden)"); await shot(s, "phone-task-" + modeV); await clean(s, "selesai tugas " + modeV);
  }
  await h.evaluate(() => window.kuisSetTab("tugas")); await h.locator("#tkList [data-tk=res]").first().click(); await clean(h, "daftar + hasil tugas");

  /* ---------- 5. Data lintas bahasa ---------- */
  console.log("5. Data lintas bahasa");
  const T0 = await tree(h), id0 = Object.keys(T0.bank)[0];
  const st = Object.values(T0.bank[id0].stats || {}); ok(st.length === 4 && st.every((x) => !/[a-z]{3}/.test(x.flag) || /cek|daya|terlalu/.test(x.flag)), "statistik butir disimpan dalam bentuk yang sama", JSON.stringify(st));
  await h.click('[data-lang="id"]'); await h.waitForFunction(() => document.querySelector("#homeTabs button")?.textContent.startsWith("Bank soal") && window.kuisSetTab && !document.querySelector("#homeTabs").classList.contains("hidden"));
  ok(JSON.stringify((await tree(h)).bank) === JSON.stringify(T0.bank), "ganti bahasa tidak mengubah bank soal");
  await h.evaluate(() => window.kuisSetTab("rekap"));
  const imp = async (name, text) => { await h.evaluate(() => (document.querySelector("#rkImport").closest("details").open = true)); await h.fill("#rkImpCourse", "Impor"); await h.setInputFiles("#rkImport", { name, mimeType: "text/csv", buffer: Buffer.from(text) }); await h.waitForTimeout(400); return h.textContent("#rkMsg"); };
  ok(/✔.*2 mahasiswa/.test(await imp("results-Hash_Basics-123456.csv", csvEN)), "CSV Inggris bisa diimpor dari antarmuka Indonesia", await h.textContent("#rkMsg"));
  await h.click('[data-lang="en"]'); await h.waitForFunction(() => document.querySelector("#homeTabs button")?.textContent.startsWith("Question bank") && window.kuisSetTab && !document.querySelector("#homeTabs").classList.contains("hidden")); await h.evaluate(() => window.kuisSetTab("rekap"));
  ok(/✔.*1 student/.test(await imp("hasil-Lama-123456.csv", '"Peringkat";"Nama/NIM";"Skor";"Jumlah benar";"Nilai 0-100";"S1";"S2"\n"1";"Ani / 242040100001";"900";"1,5";"75";"1";"0,5"')), "CSV lama Indonesia bisa diimpor dari antarmuka Inggris", await h.textContent("#rkMsg"));
  const R = Object.values((await tree(h)).rekap).filter((r) => r.course === "Impor"); ok(R.length === 2 && R.some((r) => r.title === "Hash Basics" && r.rows[0].nilai === 100) && R.some((r) => r.title === "Lama" && r.rows[0].correct === 1.5), "isi impor sama persis", JSON.stringify(R));
  await h.selectOption("#rkCourse", "Impor"); await h.click("#rkDelAll"); await h.waitForTimeout(300);
  ok(!Object.values((await tree(h)).rekap).some((r) => r.course === "Impor") && /Type DELETE/.test(dlg.at(-1)), "hapus semua: ketik DELETE");
  for (const [sel, first] of [[".btnTemplate", "# KUIS LIVE QUESTION TEMPLATE"], [".btnPrompt", "# Task: write Kuis Live questions"]]) {
    await h.evaluate(() => window.kuisSetTab("bank")); const [x] = await Promise.all([h.waitForEvent("download"), h.locator(sel).first().click()]); const t = await readDl(x); ok(t.startsWith(first), "unduhan Inggris " + sel);
    if (sel === ".btnTemplate") ok(await h.evaluate(async (t) => { const c = await import("./common.js?v=22"); const ex = t.split("\n"); const i = ex.findIndex((l) => l.startsWith("# EXAMPLES")); return c.parseQuestions([ex.find((l) => l.startsWith("question;")), ...ex.slice(i + 1).filter((l) => /^# .*;/.test(l)).map((l) => l.slice(2))].join("\n")).length; }, t) === 4, "contoh di template Inggris terbaca");
  }
  await ctx.close();
}
await browser.close(); server.close();
if (errors.length) { fail += errors.length; console.log("Galat JavaScript di halaman:\n  " + errors.join("\n  ")); }
console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
