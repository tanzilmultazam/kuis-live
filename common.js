import { tx, dec, isEN, TEMPLATE_EN, PROMPT_EN } from "./i18n.js?v=7";

export const SHAPES = ["▲", "◆", "●", "■"];
export const LETTERS = ["A", "B", "C", "D"];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (s) => document.querySelector(s);
export const show = (id) => { document.querySelectorAll("[data-screen]").forEach((e) => e.classList.toggle("hidden", e.id !== id)); };

// Poin: 1000 bila menjawab seketika, turun linear sampai 500 di detik terakhir. Salah/tidak menjawab = 0.
/* ---------- Jumlah soal tampil + rotasi ----------
 Ambil n soal acak dari bank. Bila rotate, utamakan soal yang belum pernah keluar (used = {kunci: true});
 bila sisa soal baru kurang dari n, sisanya diambil acak dari yang sudah keluar dan putaran dimulai ulang.
 Urutan asli dipertahankan (pengacakan urutan diatur terpisah). */
export const qKey = (q) => { let h = 5381; const t = (q.text || "") + "|" + (q.options || []).join("|"); for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0; return h.toString(36); };
export function pickQuestions(qs, n, used = {}, rotate = true) {
  const all = qs.map((q, i) => ({ q, i, k: qKey(q), t: kindOf(q) }));
  const freshN = all.filter((x) => !used[x.k]).length;
  if (!n || n >= qs.length) return { picked: qs.slice(), used: rotate ? Object.fromEntries(all.map((x) => [x.k, true])) : used, fresh: freshN };
  const rnd = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // Jatah per jenis soal sebanding dengan isi bank (sisa terbesar), agar campuran jenis tetap terwakili
  const groups = {}; all.forEach((x) => (groups[x.t] = groups[x.t] || []).push(x));
  const quota = Object.entries(groups).map(([t, g]) => { const e = (n * g.length) / all.length; return { t, g, q: Math.floor(e), r: e - Math.floor(e) }; });
  let left = n - quota.reduce((s, x) => s + x.q, 0);
  for (const x of rnd(quota).sort((a, b) => b.r - a.r)) { if (!left) break; if (x.q < x.g.length) { x.q++; left--; } }
  let pick = [], newUsed = {};
  for (const { g, q } of quota) {
    const own = Object.fromEntries(g.filter((x) => used[x.k]).map((x) => [x.k, true]));
    if (!rotate) { pick.push(...rnd(g).slice(0, q)); continue; }
    const fresh = rnd(g.filter((x) => !used[x.k])), old = rnd(g.filter((x) => used[x.k]));
    if (fresh.length >= q) { const p = fresh.slice(0, q); pick.push(...p); Object.assign(newUsed, own); p.forEach((x) => (newUsed[x.k] = true)); }
    else { const p = [...fresh, ...old.slice(0, q - fresh.length)]; pick.push(...p); p.forEach((x) => (newUsed[x.k] = true)); } // putaran baru untuk jenis ini
  }
  return { picked: pick.sort((a, b) => a.i - b.i).map((x) => x.q), used: rotate ? newUsed : used, fresh: freshN };
}
const kindOf = (q) => (q.tfr ? "tfr" : q.tf ? "tf" : isMulti(q) ? "multi" : "mc");
const KIND_NAME = { tf: tx("Benar/Salah"), tfr: tx("B/S + alasan"), mc: tx("PG satu jawaban"), multi: tx("PG lebih dari satu jawaban") };
export const kindsText = (qs) => Object.entries(kindsOf(qs)).map(([k, v]) => `${KIND_NAME[k]} ${v}`).join(", ");

/* ---------- PG lebih dari satu jawaban ----------
 q.correct berupa larik indeks (mis. [0, 2]) untuk soal lebih dari satu jawaban, angka untuk soal satu jawaban.
 Jawaban dikirim sebagai bitmask (A=1, B=2, C=4, D=8). Nilai soal = max(0, kunci terpilih - pengecoh terpilih) / jumlah kunci,
 sehingga kunci yang tidak dipilih maupun pengecoh yang dipilih sama-sama mengurangi nilai. */
export const isMulti = (q) => Array.isArray(q.correct);
export const keysOf = (q) => isMulti(q) ? q.correct : [q.correct];
export const keyMask = (q) => keysOf(q).reduce((m, i) => m | (1 << i), 0);
const bits = (m) => { let n = 0; for (; m; m &= m - 1) n++; return n; };
export const maskLetters = (m, n = 4) => LETTERS.slice(0, n).filter((_, i) => m & (1 << i)).join("");
export function answerFrac(q, c) {
  if (!Number.isInteger(c)) return 0;
  if (q.tfr) return c === tfrCode(q) ? 1 : 0;
  if (!isMulti(q)) return c === q.correct ? 1 : 0;
  const all = (1 << q.options.length) - 1, k = keyMask(q);
  if (c <= 0 || c > all) return 0;
  return Math.max(0, bits(c & k) - bits(c & ~k & all)) / q.correct.length;
}
// Tugas mandiri: kunci tersimpan {c, multi}; c = indeks (satu jawaban) atau bitmask (lebih dari satu jawaban)
export function keyFrac(c, key, n = 4) {
  if (!key || !Number.isInteger(c)) return 0;
  if (!key.multi) return c === key.c ? 1 : 0;
  const all = (1 << n) - 1;
  if (c <= 0 || c > all) return 0;
  return Math.max(0, bits(c & key.c) - bits(c & ~key.c & all)) / bits(key.c);
}
/* B/S + alasan (q.tfr): jawaban = pilihan B/S × 4 + indeks alasan (0-7); kunci = tfKey × 4 + correct.
 Nilai penuh hanya bila B/S dan alasan sama-sama benar; alasan salah menggugurkan jawaban B/S. */
export const tfrCode = (q) => q.tfKey * 4 + q.correct;
export const tfrLabel = (c) => (Number.isInteger(c) && c >= 0 && c < 8 ? `${["B", "S"][c >> 2]}-${LETTERS[c & 3]}` : "-");
export const answerLabel = (q, c) => q.tfr ? tfrLabel(c) : q.tf ? ["B", "S"][c] ?? "-" : isMulti(q) ? maskLetters(c, q.options.length) || "-" : LETTERS[c] ?? "-";
export const keyLabel = (q) => q.tfr ? tfrLabel(tfrCode(q)) : q.tf ? ["B", "S"][q.correct] : keysOf(q).map((i) => LETTERS[i]).join("");
export const fmtNum = (x) => dec(Math.round(x * 100) / 100);
export const csvNum = (x) => String(Math.round(x * 100) / 100).replace(".", ","); // CSV: selalu koma desimal

/* ---------- Keterangan jenis soal + cara penilaian untuk mahasiswa ----------
 kinds = {tf, mc, multi}: jumlah soal per jenis (kuis live) atau true (tugas: jenis yang mungkin muncul). */
export const kindsOf = (qs) => qs.reduce((k, q) => { const t = kindOf(q); k[t] = (k[t] || 0) + 1; return k; }, {});
export function rulesHtml(kinds = {}, opt = {}) {
  const n = (x) => (typeof x === "number" ? tx` (${x} soal)` : "");
  const types = [
    kinds.tf && tx`<li><b>Benar/Salah</b>${n(kinds.tf)}: pilih BENAR atau SALAH.</li>`,
    kinds.tfr && tx`<li><b>Benar/Salah + alasan</b>${n(kinds.tfr)}: dua langkah. Pilih BENAR atau SALAH dulu; setelah itu pilihan terkunci dan alasan baru muncul untuk dipilih.</li>`,
    kinds.mc && tx`<li><b>Pilihan ganda satu jawaban</b>${n(kinds.mc)}: pilih satu opsi.</li>`,
    kinds.multi && tx`<li><b>Pilihan ganda lebih dari satu jawaban</b>${n(kinds.multi)}: pilih semua opsi yang benar. Pilihan tersimpan otomatis, bisa diubah, dan terkunci saat waktu habis. Jumlah jawaban benar tidak diberitahukan.</li>`,
  ].filter(Boolean);
  const score = opt.live ? [
    tx("Jawaban benar mendapat 500-1000 poin: makin cepat makin tinggi. Salah atau tidak menjawab = 0 poin. Poin menentukan peringkat."),
    tx("Nilai 0-100 dihitung dari jumlah jawaban benar dibagi jumlah soal."),
  ] : [
    tx`Setiap soal bernilai sama. Nilai = jumlah jawaban benar ÷ ${opt.n ? opt.n : tx("jumlah")} soal × 100.`,
    tx("Waktu tiap soal berjalan sejak soal dibuka. Soal yang tidak dijawab sampai waktu habis bernilai 0."),
    opt.mode === "ujian" ? tx("Ujian: nilai keluar setelah deadline, tanpa kunci saat mengerjakan.") : opt.mode === "latihan" ? tx("Latihan: kunci dan pembahasan tampil setelah tiap soal dijawab; nilai langsung keluar.") : "",
  ].filter(Boolean);
  if (kinds.tfr) score.push(tx("Soal Benar/Salah + alasan: nilai penuh hanya bila BENAR/SALAH dan alasannya sama-sama tepat. Bila alasan salah, jawaban BENAR/SALAH ikut gugur (nilai 0).") + (opt.live ? tx(" Poin kecepatan hanya diberikan bila keduanya tepat, dihitung sejak alasan muncul. BENAR/SALAH yang tidak dipilih di langkah 1 = tidak menjawab.") : tx(" Waktu yang tertera dipakai bersama untuk kedua langkah.")));
  if (kinds.multi) score.push(tx("Soal lebih dari satu jawaban: nilai soal = (jawaban benar yang dipilih − pilihan salah yang dipilih) ÷ jumlah jawaban benar, minimal 0. Contoh kunci A dan C: pilih A+C = 1; A saja = 0,5; A+C+B = 0,5; A+B = 0. Setiap pilihan salah menghapus satu pilihan benar.") + (opt.live ? tx(" Poin kecepatan dihitung dari perubahan pilihan terakhir, lalu dikalikan nilai soal itu.") : ""));
  const team = opt.live && opt.teams ? [
    tx`Kuis berkelompok (${opt.teams} kelompok)${opt.myTeam ? tx`; Anda di <b>Kelompok ${opt.myTeam}</b>` : ""}.${opt.teamList ? tx(" Kelompok mengikuti daftar dosen untuk semester ini (dicocokkan lewat NIM).") : ""} Setiap anggota menjawab sendiri dari HP masing-masing.`,
    opt.teamScore === "all"
      ? tx`Poin kelompok per soal diberikan hanya bila <b>semua anggota yang hadir menjawab benar</b>, sebesar jumlah poin anggota dibagi ${opt.teamList ? tx("jumlah anggota terdaftar") : tx("jumlah anggota")}. Satu anggota salah atau tidak menjawab = 0 untuk kelompok pada soal itu.`
      : tx`Poin kelompok per soal = jumlah poin anggota dibagi <b>${opt.teamList ? tx("jumlah anggota terdaftar di daftar kelompok") : tx("jumlah anggota")}</b>. Anggota yang salah, tidak menjawab${opt.teamList ? tx(", atau tidak hadir") : ""} dihitung 0 dan menurunkan poin kelompok.`,
    tx("Pacuan dan peringkat akhir menampilkan kelompok. Nilai 0-100 Anda tetap dihitung dari jawaban Anda sendiri."),
  ] : [];
  return (types.length ? tx`<p><b>Jenis soal${opt.live ? "" : tx(" yang bisa muncul")}:</b></p><ul>${types.join("")}</ul>` : "") +
    tx`<p><b>Cara penilaian:</b></p><ul>${score.map((x) => `<li>${x}</li>`).join("")}</ul>` +
    (team.length ? tx`<p><b>Kelompok:</b></p><ul>${team.map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
}

export function points(elapsedMs, limitMs) {
  const f = Math.min(Math.max(elapsedMs / limitMs, 0), 1);
  return Math.round(1000 * (1 - f / 2));
}

/* ---------- Parser soal ----------
 Format 1 (Benar/Salah): pernyataan ; kunci (B/S/Benar/Salah) ; penjelasan(opsional)
 Format 2 (Pilihan ganda): soal ; opsi A ; opsi B ; opsi C ; opsi D ; kunci (A-D, atau mis. AC untuk lebih dari satu jawaban) ; penjelasan(opsional)
 Pemisah: tab (tempel dari Excel), titik koma, atau koma. Baris diawali # diabaikan. */
function splitLine(line, d) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"' && cur === "") q = true;
    else if (ch === d) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim()); return out;
}
const TF = { B: 0, BENAR: 0, T: 0, TRUE: 0, S: 1, SALAH: 1, F: 1, FALSE: 1 };

// Kolom waktu opsional (detik): kosong = ikut pengaturan sesi; false = tidak valid
function parseTime(v) {
  v = String(v ?? "").trim().replace(/\s*(detik|dtk|seconds?|secs?|s)$/i, "");
  if (!v) return 0;
  const n = Number(v);
  return Number.isInteger(n) && n >= 5 && n <= 300 ? n : false;
}

export function parseQuestions(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (!lines.length) throw new Error(tx("Tidak ada soal."));
  const d = lines.some((l) => l.includes("\t")) ? "\t" : lines.some((l) => l.includes(";")) ? ";" : ",";
  const qs = [], errs = [];
  lines.forEach((line, i) => {
    const c = splitLine(line, d);
    if (i === 0 && /^(soal|pernyataan|question|statement)$/i.test(c[0])) return;
    const k2 = (c[1] || "").toUpperCase();
    // Benar/Salah + alasan: pernyataan ; B/S ; alasan A ; alasan B ; alasan C ; alasan D ; kunci alasan ; penjelasan ; waktu
    if (k2 in TF && /^[A-D]$/i.test(c[6] || "") && !/^[A-D]+$/i.test(c[5] || "")) {
      const rs = c.slice(2, 6).filter((x) => x !== ""), ri = LETTERS.indexOf(c[6].toUpperCase());
      if (!c[0] || rs.length < 2 || ri >= rs.length) { errs.push(tx`Baris ${i + 1}: B/S + alasan butuh minimal 2 alasan dan kunci alasan yang ada`); return; }
      const t = parseTime(c[8]);
      if (t === false) { errs.push(tx`Baris ${i + 1}: waktu harus angka 5-300 (detik)`); return; }
      qs.push({ text: c[0], options: rs, correct: ri, tfKey: TF[k2], tfr: true, expl: c[7] || "", tf: false, ...(t ? { time: t } : {}) });
      return;
    }
    if (c.length <= 4 && k2 in TF) {
      const t = parseTime(c[3]);
      if (t === false) { errs.push(tx`Baris ${i + 1}: waktu harus angka 5-300 (detik)`); return; }
      qs.push({ text: c[0], options: ["Benar", "Salah"], correct: TF[k2], expl: c[2] || "", tf: true, ...(t ? { time: t } : {}) });
      return;
    }
    const opts = c.slice(1, 5).filter((x) => x !== "");
    const key = (c[5] || "").toUpperCase().replace(/[\s,;&+/]|DAN|AND/g, "");
    const ks = [...new Set(key.split(""))].map((x) => LETTERS.indexOf(x)).sort();
    if (!c[0] || opts.length < 2 || !ks.length || ks.some((x) => x < 0 || x >= opts.length)) { errs.push(tx`Baris ${i + 1}: format tidak dikenali`); return; }
    if (ks.length > 1 && opts.length < 3) { errs.push(tx`Baris ${i + 1}: soal lebih dari satu jawaban butuh minimal 3 opsi`); return; }
    if (ks.length > 1 && ks.length >= opts.length) { errs.push(tx`Baris ${i + 1}: kunci tidak boleh semua opsi (sisakan minimal satu pengecoh)`); return; }
    const t = parseTime(c[7]);
    if (t === false) { errs.push(tx`Baris ${i + 1}: waktu harus angka 5-300 (detik)`); return; }
    qs.push({ text: c[0], options: opts, correct: ks.length > 1 ? ks : ks[0], expl: c[6] || "", tf: false, ...(t ? { time: t } : {}) });
  });
  if (errs.length) throw new Error(errs.slice(0, 5).join("\n"));
  if (!qs.length) throw new Error(tx("Tidak ada soal yang valid."));
  return qs;
}

/* ---------- Pemeriksa bias panjang opsi ----------
 Bila kunci terlalu sering menjadi opsi terpanjang, mahasiswa bisa menebak tanpa memahami soal. */
export function lengthBias(qs) {
  const mc = qs.map((q, i) => ({ q, i })).filter(({ q }) => !q.tf && q.options.length >= 3);
  const hits = mc.filter(({ q }) => {
    const L = q.options.map((o) => o.length), ks = keysOf(q);
    const k = Math.min(...ks.map((j) => L[j])); // lebih dari satu jawaban: kunci terpendek pun lebih panjang dari semua pengecoh
    const other = Math.max(...L.filter((_, j) => !ks.includes(j)));
    return k > other * 1.1; // kunci jelas lebih panjang (>10%) dari opsi lain
  }).map(({ i }) => i + 1);
  const comb = (n, r) => { let x = 1; for (let i = 0; i < r; i++) x = x * (n - i) / (i + 1); return x; };
  const expected = mc.reduce((s, { q }) => s + 1 / comb(q.options.length, keysOf(q).length), 0);
  const warn = mc.length >= 4 && hits.length >= 3 && hits.length > expected + 0.2 * mc.length;
  return { n: mc.length, hits, warn };
}
export const biasText = (b) => b.warn
  ? tx`⚠ Kunci adalah opsi terpanjang pada ${b.hits.length} dari ${b.n} soal pilihan ganda (soal ${b.hits.join(", ")}). Mahasiswa bisa menebak dari panjang opsi; samakan panjang pengecoh.`
  : "";

/* ---------- Pemeriksa kata mutlak pada soal Benar/Salah ----------
 Pernyataan berkata mutlak (selalu, mustahil, penuh, ...) yang hampir selalu berkunci S menjadi petunjuk tebakan. */
const ABS = /\b(selalu|tidak pernah|tak pernah|mustahil|pasti|semua|seluruh(nya)?|sepenuhnya|penuh|otomatis|satu-satunya|hanya|sama sekali|mutlak|setiap)\b/i;
export function tfCue(qs) {
  const tf = qs.map((q, i) => ({ q, i })).filter(({ q }) => q.tf || q.tfr);
  const abs = tf.filter(({ q }) => ABS.test(q.text));
  const asS = abs.filter(({ q }) => (q.tfr ? q.tfKey : q.correct) === 1);
  const share = abs.length ? asS.length / abs.length : 0;
  const warn = abs.length >= 3 && share >= 0.8;
  return { n: tf.length, abs: abs.map(({ i }) => i + 1), asS: asS.length, warn };
}
export const tfCueText = (c) => c.warn
  ? tx`⚠ Benar/Salah: ${c.asS} dari ${c.abs.length} pernyataan berkata mutlak (selalu, mustahil, penuh, ...) berkunci S (soal ${c.abs.join(", ")}). Mahasiswa bisa menebak "Salah" dari kata itu; tambahkan pernyataan berkata mutlak yang benar, atau rumuskan ulang.`
  : "";
/* ---------- Simulasi tebakan berbasis ciri tekstual ----------
 Menghitung peluang benar bila mahasiswa memilih opsi hanya dari satu ciri permukaan (panjang, jumlah kata,
 kesamaan kata dengan soal, kata mutlak), tanpa memahami materi. Opsi yang seri dipilih acak.
 Berlaku untuk PG satu jawaban (>= 3 opsi) dan alasan pada B/S + alasan; PG lebih dari satu jawaban tidak dihitung.
 Ambang: z >= 2,5 terhadap tebakan acak, sehingga paket kecil tidak ditandai hanya karena kebetulan. */
const STOP = new Set(("yang dan atau di ke dari untuk adalah ialah merupakan dengan pada dalam oleh ini itu sebagai apa apakah berikut menurut tersebut " +
  "akan dapat bisa telah sudah juga karena agar maka bahwa para suatu sebuah satu dua hal secara antara terhadap tentang serta lebih paling " +
  "mana manakah berapa siapa bagaimana mengapa kapan jika bila maupun ada tidak bukan kecuali harus wajib boleh masih belum saat ketika " +
  "seorang orang pihak dia ia mereka kami kita nya pun lah kah tepat benar salah pernyataan").split(" "));
const words = (t) => (String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
const content = (t) => new Set(words(t).filter((w) => w.length >= 3 && !STOP.has(w)));
const CUE = /\b(selalu|tidak pernah|tak pernah|mustahil|pasti|semua|seluruh(nya)?|sepenuhnya|penuh|otomatis|satu-satunya|hanya|sama sekali|mutlak|setiap|tidak|bukan|kecuali|tanpa)\b/i;
// Daftar kata umum, kata mutlak, dan negasi di atas hanya bahasa Indonesia. Untuk soal berbahasa Inggris, ciri panjang tetap berlaku,
// tetapi ciri kesamaan kata, kata mutlak/negasi, dan tfCue() tidak; guessTable() memberi tahu dosen.
const EN_WORDS = new Set("the of and is are was were to in that which with for by from be not can this an as on or".split(" "));
const ID_WORDS = new Set("yang dan di ke dari untuk adalah dengan pada dalam oleh ini itu sebagai tidak dapat atau karena secara".split(" "));
export function looksEnglish(qs) {
  let en = 0, id = 0;
  for (const q of qs) for (const w of words([q.text, ...(q.tf ? [] : q.options)].join(" "))) { if (EN_WORDS.has(w)) en++; else if (ID_WORDS.has(w)) id++; }
  return en > id;
}
export function guessSim(qs) {
  const items = qs.map((q, i) => ({ q, i })).filter(({ q }) => !q.tf && !isMulti(q) && q.options.length >= 3);
  const n = items.length;
  // peluang kena bila memilih acak di antara opsi yang skornya sama dengan target
  const pick = (vals, key, target) => { const S = vals.map((v, j) => (v === target ? j : -1)).filter((j) => j >= 0); return S.includes(key) ? 1 / S.length : 0; };
  const rank = (vals, r, fromLong) => { const s = [...vals].sort((a, b) => (fromLong ? b - a : a - b)); return s[Math.min(r, s.length - 1)]; };
  const strat = [
    [tx("Kesamaan kata soal dan jawaban"), (o, st) => { const v = o.map((x) => [...content(x)].filter((w) => st.has(w)).length); return { v, t: Math.max(...v) }; }],
    [tx("Karakter paling banyak"), (o) => { const v = o.map((x) => x.length); return { v, t: rank(v, 0, true) }; }],
    [tx("Karakter paling sedikit"), (o) => { const v = o.map((x) => x.length); return { v, t: rank(v, 0) }; }],
    [tx("Terpanjang kedua (karakter)"), (o) => { const v = o.map((x) => x.length); return { v, t: rank(v, 1, true) }; }],
    [tx("Terpendek kedua (karakter)"), (o) => { const v = o.map((x) => x.length); return { v, t: rank(v, 1) }; }],
    [tx("Kata paling banyak"), (o) => { const v = o.map((x) => words(x).length); return { v, t: rank(v, 0, true) }; }],
    [tx("Kata paling sedikit"), (o) => { const v = o.map((x) => words(x).length); return { v, t: rank(v, 0) }; }],
    [tx("Hindari opsi berkata mutlak/negasi"), (o) => { const v = o.map((x) => (CUE.test(x) ? 0 : 1)); return { v, t: 1 }; }],
    [tx("Pilih opsi berkata mutlak/negasi"), (o) => { const v = o.map((x) => (CUE.test(x) ? 1 : 0)); return { v, t: 1 }; }],
  ];
  const base = items.reduce((s, { q }) => s + 1 / q.options.length, 0);
  const sd = Math.sqrt(items.reduce((s, { q }) => s + (1 / q.options.length) * (1 - 1 / q.options.length), 0)) || 1;
  const rows = strat.map(([name, f]) => {
    let hit = 0; const qn = [];
    for (const { q, i } of items) {
      const { v, t } = f(q.options, content(q.text));
      const h = pick(v, q.correct, t); hit += h;
      if (h === 1 && v.some((x) => x !== t)) qn.push(i + 1); // kunci satu-satunya opsi dengan ciri ini
    }
    const z = (hit - base) / sd;
    return { name, rate: n ? hit / n : 0, z, warn: n >= 8 && z >= 2.5, qn };
  });
  return { n, base: n ? base / n : 0, rows, english: looksEnglish(qs) };
}
export const guessText = (g) => g.rows.filter((r) => r.warn).map((r) =>
  tx`⚠ Tebakan "${r.name}" benar ${pct(r.rate)} dari ${g.n} soal (acak ${pct(g.base)}). Kunci menonjol pada soal ${r.qn.slice(0, 15).join(", ")}${r.qn.length > 15 ? ", ..." : ""}.`).join("\n");
const pct = (x) => dec((x * 100).toFixed(1)) + "%";
export const guessTable = (g) => !g.n ? "" : tx`Uji tebakan: ${g.n} soal pilihan ganda satu jawaban/alasan B/S. Tebakan acak ${pct(g.base)}. Ditandai ⚠ bila jauh di atas acak (z ≥ 2,5).\n` +
  g.rows.map((r) => `${r.warn ? "⚠" : r.z >= 1.5 ? "·" : " "} ${r.name}: ${pct(r.rate)} (z ${dec(r.z.toFixed(1))})${r.qn.length && r.z > 0 ? tx`, kunci menonjol: soal ${r.qn.slice(0, 12).join(", ")}${r.qn.length > 12 ? ", ..." : ""}` : ""}`).join("\n") +
  (g.english ? "\n" + tx("Catatan: soal tampak berbahasa Inggris. Ciri panjang (karakter, jumlah kata) tetap berlaku; ciri kesamaan kata, kata mutlak/negasi, dan peringatan Benar/Salah berkata mutlak hanya disusun untuk bahasa Indonesia, jadi jangan dijadikan dasar.") : "");
export const qualityWarnings = (qs) => [biasText(lengthBias(qs)), tfCueText(tfCue(qs)), guessText(guessSim(qs))].filter(Boolean);

/* ---------- Template soal ---------- */
export const TEMPLATE = isEN ? TEMPLATE_EN : `# TEMPLATE SOAL KUIS LIVE
# Simpan sebagai .csv (UTF-8). Satu soal per baris. Pemisah: titik koma (;).
# Baris yang diawali # diabaikan. Hapus atau biarkan baris panduan ini.
#
# FORMAT 1, Benar/Salah:   pernyataan ; B atau S ; penjelasan ; waktu
# FORMAT 3, Benar/Salah + alasan:
#   pernyataan ; B atau S ; alasan A ; alasan B ; alasan C ; alasan D ; kunci alasan (A-D) ; penjelasan ; waktu
#   - Mahasiswa memilih BENAR/SALAH, lalu memilih alasan. Tiap klik langsung terkunci.
#   - Nilai penuh hanya bila B/S dan alasannya sama-sama tepat. Alasan salah = jawaban B/S gugur (0).
#   - Boleh 2-4 alasan; kolom kunci alasan tetap di posisi ke-7.
#   - Alasan yang benar harus menjelaskan MENGAPA pernyataan itu B atau S. Pengecoh boleh berupa
#     alasan yang mendukung jawaban B/S yang keliru, atau alasan keliru untuk jawaban yang benar.
#   - Kaidah panjang opsi berlaku juga untuk alasan: kunci alasan jangan selalu yang terpanjang.
#
# FORMAT 2, Pilihan ganda: soal ; opsi A ; opsi B ; opsi C ; opsi D ; kunci (A-D) ; penjelasan ; waktu
#   - Lebih dari satu jawaban benar: tulis semua huruf kunci tanpa spasi, mis. AC atau ABD.
#     Mahasiswa memilih beberapa opsi; terkunci sendiri saat waktu habis (jumlah kunci tidak diberitahukan).
#     Nilai soal = (kunci terpilih - pengecoh terpilih) / jumlah kunci, minimal 0.
#     Contoh kunci AC: pilih A+C = 1; pilih A saja = 0,5; pilih A+C+B = 0,5; pilih A+B = 0.
#     Butuh minimal 3 opsi dan minimal satu pengecoh (kunci tidak boleh semua opsi).
#   - Kolom waktu (detik, 5-300) boleh dikosongkan: soal itu memakai waktu dari pengaturan sesi.
#     Contoh: 10 untuk semua soal pendek; soal kasus butuh 20-30.
#   - Boleh 2-4 opsi; kosongkan kolom opsi yang tidak dipakai, kolom kunci tetap di posisi ke-6.
#   - Teks yang mengandung titik koma diapit tanda kutip ganda: "teks; lanjutan".
#   - Benar/Salah dan pilihan ganda boleh dicampur dalam satu file.
#
# KAIDAH MUTU SOAL (agar tidak bisa ditebak tanpa memahami materi):
#   Berlaku untuk opsi pilihan ganda DAN alasan pada B/S + alasan.
#   1. Panjang setara: selisih jumlah karakter maksimal ±20% DAN selisih jumlah kata maksimal 2.
#   2. Peringkat panjang kunci dirotasi: kunci menjadi opsi terpendek, kedua terpendek, kedua terpanjang,
#      dan terpanjang masing-masing pada ±1/4 soal. Jangan menghindari peringkat tertentu.
#   3. Kesamaan kata: kata isi dari kalimat soal (istilah, frasa kunci) TIDAK boleh muncul hanya di kunci.
#      Bila istilah soal perlu ada di opsi, munculkan juga di minimal dua pengecoh, atau parafrasekan soalnya.
#      Buruk: "UU induk transaksi elektronik adalah" + kunci "UU Informasi dan Transaksi Elektronik".
#   4. Pengecoh berdekatan secara konseptual: satu kategori dan satu tingkat dengan kunci (semua UU,
#      semua asas, semua lembaga, semua akibat hukum), berupa miskonsepsi yang nyata, bukan absurd.
#   5. Kata mutlak, negasi, dan pengecualian (selalu, hanya, semua, otomatis, tidak, bukan, kecuali, tanpa)
#      dipakai seimbang di kunci dan pengecoh; jangan hanya di pengecoh.
#   6. Posisi kunci diacak murni (A-D ±25%), TANPA aturan buatan seperti "huruf sama maksimal 3 kali
#      berturut-turut"; aturan semacam itu sendiri membentuk pola. Aktifkan juga "Acak urutan opsi".
#      Soal lebih dari satu jawaban: variasikan jumlah kunci (2 atau 3) dan jangan selalu
#      opsi-opsi terpanjang yang menjadi kunci.
#   7. Benar/Salah: jumlah B dan S seimbang; pernyataan berkata mutlak juga ada yang berkunci B.
#      B/S + alasan: seimbangkan B dan S, sebar posisi kunci alasan A-D.
#   8. Penjelasan singkat menyebut dasar (bab/subbab/pasal), tampil setelah soal ditutup.
#   9. Setiap soal berdiri sendiri: jangan merujuk "soal sebelumnya" atau "kasus di atas",
#      karena soal bisa diambil acak (Jumlah soal, rotasi, tugas mandiri) dan urutannya diacak.
#  10. Untuk rotasi atau tugas mandiri, siapkan bank 3-4 kali jumlah soal per sesi
#      (mis. 40 soal untuk 10 soal per sesi) dengan tingkat kesulitan merata.
#  11. Sebelum dipakai, klik "Uji tebakan" di editor bank soal. Aplikasi mensimulasikan tebakan dari
#      panjang opsi, jumlah kata, kesamaan kata soal-kunci, dan kata mutlak, lalu menandai ⚠ ciri yang
#      jauh di atas tebakan acak (25% untuk 4 opsi) beserta nomor soal yang perlu diperbaiki.
#
# CONTOH (hapus tanda # di depan untuk memakainya):
# Fungsi hash mengenkripsi isi transaksi.;S;Salah. Hash menjaga integritas, bukan kerahasiaan.;10
# Finalitas pada Proof of Work bersifat;Langsung final setelah satu blok ditambang;Probabilistik dan makin kuat seiring blok baru;Ditentukan oleh suara mayoritas validator;Final setelah disahkan oleh pengembang inti;B;Peluang pembatalan menurun seiring bertambahnya blok.;10
# Smart contract yang sudah di-deploy di Ethereum dapat diubah pengembangnya kapan saja.;S;Kode di blockchain bersifat immutable, perubahan butuh pola proxy yang dirancang sejak awal;Pengembang memegang kunci admin bawaan pada setiap kontrak;Node validator dapat menolak versi kontrak lama;Kode kontrak tersimpan di server pengembang;A;Bytecode kontrak tidak bisa diubah setelah deploy.;10
# Sifat yang dijaga fungsi hash kriptografis adalah;Tahan tabrakan;Dapat dibalik dengan kunci privat;Keluaran berubah besar bila masukan berubah sedikit;Panjang keluaran mengikuti panjang masukan;AC;Hash tahan tabrakan dan berefek longsoran, tetapi tidak dapat dibalik dan panjangnya tetap.;10
soal;A;B;C;D;kunci;penjelasan;waktu
`;

/* ---------- Prompt AI untuk membuat soal (unduh sebagai .md) ---------- */
export const PROMPT = isEN ? PROMPT_EN : `# Tugas: buat soal Kuis Live dari materi terlampir

Kerjakan langsung sampai selesai. Jangan bertanya balik dan jangan hanya memberi contoh atau rencana. Bila berkas template soal ikut diunggah, pakai hanya sebagai rujukan format; bila berbeda, ikuti berkas ini. Bila materi belum terlampir, minta materinya saja.

## Pengaturan (dosen boleh mengubah angka sebelum mengirim)

| Jenis soal | Jumlah |
|---|---|
| 1. Benar/Salah | 5 |
| 2. Pilihan ganda, satu jawaban | 5 |
| 3. Pilihan ganda, lebih dari satu jawaban | 5 |
| 4. Benar/Salah + alasan | 5 |

- Waktu: 10 detik untuk SEMUA soal, apa pun jenisnya. (Benar/Salah + alasan tampil dua langkah di aplikasi, masing-masing 10 detik; kolom waktunya tetap 10.)
- Tingkat: pemahaman dan penerapan, untuk mahasiswa S1 Ilmu Hukum.

## Syarat wajib

1. Buat KEEMPAT jenis soal dengan jumlah persis seperti tabel. Jenis berjumlah 0 dilewati. Jangan mengganti satu jenis dengan jenis lain. Bila materi terasa kurang, uji konsep yang sama dari sisi berbeda dan sebutkan hal itu setelah blok CSV.
2. Kolom waktu di setiap baris berisi angka waktu dari pengaturan. Jangan menyesuaikannya dengan tingkat kesulitan.
3. Soal harus terbaca dalam waktu itu. Untuk 10 detik: kalimat soal maksimal 15 kata, tiap opsi atau alasan maksimal 5 kata, tanpa skenario kasus. Untuk 20 detik atau lebih, batasnya 25 kata dan 8 kata, dan skenario singkat boleh dipakai.

## Format keluaran

Satu blok kode CSV, pemisah titik koma, tanpa teks lain di dalam blok, urut jenis 1 sampai 4. Contoh satu baris untuk tiap jenis (tiru formatnya, jangan salin isinya):

\`\`\`csv
soal;A;B;C;D;kunci;penjelasan;waktu
Fungsi hash mengenkripsi isi transaksi.;S;Hash menjaga integritas, bukan kerahasiaan.;10
Finalitas pada Proof of Work bersifat;Langsung dan mutlak;Probabilistik dan bertahap;Ditentukan suara mayoritas;Disahkan pengembang inti;B;Peluang pembatalan menurun seiring bertambahnya blok.;10
Sifat fungsi hash kriptografis (bisa lebih dari satu);Tahan tabrakan;Dapat dibalik;Berefek longsoran;Panjang keluaran berubah;AC;Hash tidak dapat dibalik dan panjangnya tetap.;10
Kode smart contract mudah diubah setelah di-deploy.;S;Kodenya bersifat immutable;Validator menolak versi lama;Kuncinya dipegang pengguna;Servernya milik pengembang;A;Bytecode tidak berubah setelah deploy.;10
\`\`\`

- Benar/Salah: \`pernyataan;B atau S;penjelasan;waktu\` (4 kolom)
- Pilihan ganda: \`soal;opsi A;opsi B;opsi C;opsi D;kunci A-D;penjelasan;waktu\` (8 kolom)
- Pilihan ganda lebih dari satu jawaban: format sama, kolom kunci berisi 2 atau 3 huruf tanpa spasi (mis. \`AC\` atau \`ABD\`), minimal satu pengecoh. Kalimat soal memberi tahu bahwa jawaban bisa lebih dari satu, tanpa menyebut jumlahnya.
- Benar/Salah + alasan: \`pernyataan;B atau S;alasan A;alasan B;alasan C;alasan D;kunci alasan A-D;penjelasan;waktu\` (9 kolom). Alasan yang benar menjelaskan mengapa pernyataan itu B atau S; pengecoh berupa alasan yang keliru tetapi terdengar benar, atau mendukung jawaban B/S yang salah.
- Teks yang mengandung titik koma diapit tanda kutip ganda.

## Kaidah mutu anti-tebakan (wajib). Berlaku untuk opsi pilihan ganda dan alasan pada B/S + alasan:
1. Panjang setara: selisih jumlah karakter antaropsi maksimal ±20% dan selisih jumlah kata maksimal 2.
2. Peringkat panjang kunci dirotasi secara sengaja: dalam satu set, kunci menjadi opsi terpendek, kedua terpendek, kedua terpanjang, dan terpanjang masing-masing pada sekitar seperempat soal (mis. 20 soal: 5-5-5-5). Lakukan hal yang sama untuk peringkat jumlah kata.
3. Kesamaan kata soal-kunci: kata isi dari kalimat soal (istilah, frasa kunci, nama lembaga) tidak boleh muncul hanya di kunci. Bila istilah itu perlu muncul di opsi, munculkan juga di minimal dua pengecoh; bila tidak bisa, parafrasekan kalimat soal. Contoh buruk: soal "undang-undang induk transaksi elektronik" dengan kunci "UU Informasi dan Transaksi Elektronik". Perbaikan: tanyakan fungsinya ("UU yang mengakui informasi elektronik sebagai alat bukti hukum yang sah") dan buat pengecoh yang juga menyebut ranah elektronik/digital.
4. Pengecoh berdekatan secara konseptual: satu kategori dan satu tingkat dengan kunci (semua UU, semua asas, semua lembaga, semua akibat hukum), berupa miskonsepsi yang nyata dan sama gaya bahasanya dengan kunci, tidak absurd.
5. Kata mutlak, negasi, dan pengecualian (selalu, hanya, semua, otomatis, mustahil, tidak, bukan, kecuali, tanpa) dipakai seimbang di kunci dan pengecoh; jangan hanya di pengecoh. Pada Benar/Salah, pernyataan berkata mutlak juga harus ada yang berkunci B.
6. Posisi kunci diacak murni (A, B, C, D masing-masing sekitar 25%). Jangan memakai aturan buatan seperti "huruf yang sama maksimal tiga kali berturut-turut" atau rotasi A-B-C-D, karena aturan itu sendiri membentuk pola. Pada soal lebih dari satu jawaban, variasikan jumlah kunci (2 atau 3) dan kombinasinya; kunci tidak boleh secara sistematis menjadi opsi-opsi terpanjang.
7. Benar/Salah (termasuk B/S + alasan): jumlah B dan S seimbang; posisi kunci alasan tersebar merata.
8. Penjelasan 1–2 kalimat, menyebut bab/subbab/pasal sumber. Jangan mengarang nomor pasal; tulis "perlu verifikasi" bila ragu.
9. Soal kasus hanya bila waktu 20 detik atau lebih, diawali skenario singkat (maksimal 2 kalimat).
10. Setiap soal berdiri sendiri: tidak merujuk soal lain ("soal sebelumnya", "kasus di atas"), karena aplikasi dapat mengambil soal secara acak dan mengacak urutannya.
11. Bila jumlah soal besar (bank untuk rotasi atau tugas mandiri), sebar tingkat kesulitan merata dan hindari dua soal yang menguji fakta yang sama persis.

## Periksa sebelum menjawab

Pertama, hitung jumlah baris tiap jenis dan nilai kolom waktunya. Bila tidak persis sama dengan pengaturan, perbaiki dulu. Tampilkan hasil hitungan ini tepat setelah blok CSV.

Lalu tampilkan tabel per soal: nomor, kunci, jumlah karakter A/B/C/D, jumlah kata A/B/C/D, peringkat panjang kunci (1 = terpendek), dan kata isi soal yang muncul di kunci serta di pengecoh. Di bawahnya hitung untuk seluruh set: persentase kunci = opsi terpanjang, terpendek, kata terbanyak, kata tersedikit, dan persentase soal yang kuncinya satu-satunya opsi berisi kata dari soal. Target empat angka pertama sekitar 25% untuk soal 4 opsi; angka terakhir tidak boleh lebih tinggi daripada persentase soal yang pengecohnya menjadi satu-satunya opsi berisi kata dari soal (bila kata soal tidak pernah muncul di opsi, mahasiswa justru bisa menyingkirkan opsi yang mengulang kata soal). Bila ada yang menyimpang jauh, perbaiki soalnya dulu, baru tampilkan hasil akhir.

---

Catatan untuk dosen (bukan instruksi untuk AI): simpan sebagai \`.csv\` (UTF-8), lalu di layar dosen klik **Impor file CSV**. Klik **Uji tebakan** di editor; bila ada ciri bertanda ⚠, minta AI memperbaiki soal yang disebut (menyetarakan panjang, mengganti kata yang hanya ada di kunci, atau menambah kata mutlak pada kunci). Waktu saat kuis mengikuti pengaturan **Waktu per soal** di layar dosen; kolom waktu di file dipakai hanya bila **Pakai kolom waktu dari file soal** dicentang.
`;
