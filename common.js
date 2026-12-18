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
  const all = qs.map((q, i) => ({ q, i, k: qKey(q) }));
  if (!n || n >= qs.length) return { picked: qs.slice(), used: rotate ? Object.fromEntries(all.map((x) => [x.k, true])) : used, fresh: all.filter((x) => !used[x.k]).length };
  const rnd = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  let pick, newUsed;
  if (!rotate) { pick = rnd(all).slice(0, n); newUsed = used; }
  else {
    const fresh = rnd(all.filter((x) => !used[x.k])), old = rnd(all.filter((x) => used[x.k]));
    if (fresh.length >= n) { pick = fresh.slice(0, n); newUsed = { ...used }; pick.forEach((x) => (newUsed[x.k] = true)); }
    else { pick = [...fresh, ...old.slice(0, n - fresh.length)]; newUsed = Object.fromEntries(pick.map((x) => [x.k, true])); } // putaran baru
  }
  const fresh = all.filter((x) => !used[x.k]).length;
  return { picked: pick.sort((a, b) => a.i - b.i).map((x) => x.q), used: newUsed, fresh };
}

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
export const fmtNum = (x) => String(Math.round(x * 100) / 100).replace(".", ",");

/* ---------- Keterangan jenis soal + cara penilaian untuk mahasiswa ----------
 kinds = {tf, mc, multi}: jumlah soal per jenis (kuis live) atau true (tugas: jenis yang mungkin muncul). */
export const kindsOf = (qs) => qs.reduce((k, q) => { const t = q.tfr ? "tfr" : q.tf ? "tf" : isMulti(q) ? "multi" : "mc"; k[t] = (k[t] || 0) + 1; return k; }, {});
export function rulesHtml(kinds = {}, opt = {}) {
  const n = (x) => (typeof x === "number" ? ` (${x} soal)` : "");
  const types = [
    kinds.tf && `<li><b>Benar/Salah</b>${n(kinds.tf)}: pilih BENAR atau SALAH.</li>`,
    kinds.tfr && `<li><b>Benar/Salah + alasan</b>${n(kinds.tfr)}: pilih BENAR atau SALAH, lalu pilih alasannya, kemudian tekan <b>Kirim</b>.</li>`,
    kinds.mc && `<li><b>Pilihan ganda satu jawaban</b>${n(kinds.mc)}: pilih satu opsi.</li>`,
    kinds.multi && `<li><b>Pilihan ganda lebih dari satu jawaban</b>${n(kinds.multi)}: pilih semua opsi yang benar, lalu tekan <b>Kirim</b>. Jumlah jawaban benar tidak diberitahukan.</li>`,
  ].filter(Boolean);
  const score = opt.live ? [
    "Jawaban benar mendapat 500-1000 poin: makin cepat makin tinggi. Salah atau tidak menjawab = 0 poin. Poin menentukan peringkat.",
    "Nilai 0-100 dihitung dari jumlah jawaban benar dibagi jumlah soal.",
  ] : [
    `Setiap soal bernilai sama. Nilai = jumlah jawaban benar ÷ ${opt.n ? opt.n : "jumlah"} soal × 100.`,
    "Waktu tiap soal berjalan sejak soal dibuka. Soal yang tidak dijawab sampai waktu habis bernilai 0.",
    opt.mode === "ujian" ? "Ujian: nilai keluar setelah deadline, tanpa kunci saat mengerjakan." : opt.mode === "latihan" ? "Latihan: kunci dan pembahasan tampil setelah tiap soal dijawab; nilai langsung keluar." : "",
  ].filter(Boolean);
  if (kinds.tfr) score.push("Soal Benar/Salah + alasan: nilai penuh hanya bila BENAR/SALAH dan alasannya sama-sama tepat. Bila alasan salah, jawaban BENAR/SALAH ikut gugur (nilai 0)." + (opt.live ? " Poin kecepatan hanya diberikan bila keduanya tepat." : ""));
  if (kinds.multi) score.push("Soal lebih dari satu jawaban: nilai soal = (jawaban benar yang dipilih − pilihan salah yang dipilih) ÷ jumlah jawaban benar, minimal 0. Contoh kunci A dan C: pilih A+C = 1; A saja = 0,5; A+C+B = 0,5; A+B = 0. Memilih semua opsi tidak menguntungkan." + (opt.live ? " Poin kecepatan dikalikan nilai soal itu." : ""));
  return (types.length ? `<p><b>Jenis soal${opt.live ? "" : " yang bisa muncul"}:</b></p><ul>${types.join("")}</ul>` : "") +
    `<p><b>Cara penilaian:</b></p><ul>${score.map((x) => `<li>${x}</li>`).join("")}</ul>`;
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
  v = String(v ?? "").trim().replace(/\s*(detik|dtk|s)$/i, "");
  if (!v) return 0;
  const n = Number(v);
  return Number.isInteger(n) && n >= 5 && n <= 300 ? n : false;
}

export function parseQuestions(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (!lines.length) throw new Error("Tidak ada soal.");
  const d = lines.some((l) => l.includes("\t")) ? "\t" : lines.some((l) => l.includes(";")) ? ";" : ",";
  const qs = [], errs = [];
  lines.forEach((line, i) => {
    const c = splitLine(line, d);
    if (i === 0 && /^(soal|pernyataan|question)$/i.test(c[0])) return;
    const k2 = (c[1] || "").toUpperCase();
    // Benar/Salah + alasan: pernyataan ; B/S ; alasan A ; alasan B ; alasan C ; alasan D ; kunci alasan ; penjelasan ; waktu
    if (k2 in TF && /^[A-D]$/i.test(c[6] || "") && !/^[A-D]+$/i.test(c[5] || "")) {
      const rs = c.slice(2, 6).filter((x) => x !== ""), ri = LETTERS.indexOf(c[6].toUpperCase());
      if (!c[0] || rs.length < 2 || ri >= rs.length) { errs.push(`Baris ${i + 1}: B/S + alasan butuh minimal 2 alasan dan kunci alasan yang ada`); return; }
      const t = parseTime(c[8]);
      if (t === false) { errs.push(`Baris ${i + 1}: waktu harus angka 5-300 (detik)`); return; }
      qs.push({ text: c[0], options: rs, correct: ri, tfKey: TF[k2], tfr: true, expl: c[7] || "", tf: false, ...(t ? { time: t } : {}) });
      return;
    }
    if (c.length <= 4 && k2 in TF) {
      const t = parseTime(c[3]);
      if (t === false) { errs.push(`Baris ${i + 1}: waktu harus angka 5-300 (detik)`); return; }
      qs.push({ text: c[0], options: ["Benar", "Salah"], correct: TF[k2], expl: c[2] || "", tf: true, ...(t ? { time: t } : {}) });
      return;
    }
    const opts = c.slice(1, 5).filter((x) => x !== "");
    const key = (c[5] || "").toUpperCase().replace(/[\s,;&+/]|DAN/g, "");
    const ks = [...new Set(key.split(""))].map((x) => LETTERS.indexOf(x)).sort();
    if (!c[0] || opts.length < 2 || !ks.length || ks.some((x) => x < 0 || x >= opts.length)) { errs.push(`Baris ${i + 1}: format tidak dikenali`); return; }
    if (ks.length > 1 && opts.length < 3) { errs.push(`Baris ${i + 1}: soal lebih dari satu jawaban butuh minimal 3 opsi`); return; }
    if (ks.length > 1 && ks.length >= opts.length) { errs.push(`Baris ${i + 1}: kunci tidak boleh semua opsi (sisakan minimal satu pengecoh)`); return; }
    const t = parseTime(c[7]);
    if (t === false) { errs.push(`Baris ${i + 1}: waktu harus angka 5-300 (detik)`); return; }
    qs.push({ text: c[0], options: opts, correct: ks.length > 1 ? ks : ks[0], expl: c[6] || "", tf: false, ...(t ? { time: t } : {}) });
  });
  if (errs.length) throw new Error(errs.slice(0, 5).join("\n"));
  if (!qs.length) throw new Error("Tidak ada soal yang valid.");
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
  ? `⚠ Kunci adalah opsi terpanjang pada ${b.hits.length} dari ${b.n} soal pilihan ganda (soal ${b.hits.join(", ")}). Mahasiswa bisa menebak dari panjang opsi; samakan panjang pengecoh.`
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
  ? `⚠ Benar/Salah: ${c.asS} dari ${c.abs.length} pernyataan berkata mutlak (selalu, mustahil, penuh, ...) berkunci S (soal ${c.abs.join(", ")}). Mahasiswa bisa menebak "Salah" dari kata itu; tambahkan pernyataan berkata mutlak yang benar, atau rumuskan ulang.`
  : "";
export const qualityWarnings = (qs) => [biasText(lengthBias(qs)), tfCueText(tfCue(qs))].filter(Boolean);

/* ---------- Template soal ---------- */
export const TEMPLATE = `# TEMPLATE SOAL KUIS LIVE
# Simpan sebagai .csv (UTF-8). Satu soal per baris. Pemisah: titik koma (;).
# Baris yang diawali # diabaikan. Hapus atau biarkan baris panduan ini.
#
# FORMAT 1, Benar/Salah:   pernyataan ; B atau S ; penjelasan ; waktu
# FORMAT 3, Benar/Salah + alasan:
#   pernyataan ; B atau S ; alasan A ; alasan B ; alasan C ; alasan D ; kunci alasan (A-D) ; penjelasan ; waktu
#   - Mahasiswa memilih BENAR/SALAH, lalu memilih alasan, kemudian Kirim.
#   - Nilai penuh hanya bila B/S dan alasannya sama-sama tepat. Alasan salah = jawaban B/S gugur (0).
#   - Boleh 2-4 alasan; kolom kunci alasan tetap di posisi ke-7.
#   - Alasan yang benar harus menjelaskan MENGAPA pernyataan itu B atau S. Pengecoh boleh berupa
#     alasan yang mendukung jawaban B/S yang keliru, atau alasan keliru untuk jawaban yang benar.
#   - Kaidah panjang opsi berlaku juga untuk alasan: kunci alasan jangan selalu yang terpanjang.
#
# FORMAT 2, Pilihan ganda: soal ; opsi A ; opsi B ; opsi C ; opsi D ; kunci (A-D) ; penjelasan ; waktu
#   - Lebih dari satu jawaban benar: tulis semua huruf kunci tanpa spasi, mis. AC atau ABD.
#     Mahasiswa memilih beberapa opsi lalu menekan Kirim (jumlah kunci tidak diberitahukan).
#     Nilai soal = (kunci terpilih - pengecoh terpilih) / jumlah kunci, minimal 0.
#     Contoh kunci AC: pilih A+C = 1; pilih A saja = 0,5; pilih A+C+B = 0,5; pilih A+B = 0.
#     Butuh minimal 3 opsi dan minimal satu pengecoh (kunci tidak boleh semua opsi).
#   - Kolom waktu (detik, 5-300) boleh dikosongkan: soal itu memakai waktu dari pengaturan sesi.
#     Contoh: soal kasus 30, soal Benar/Salah pendek 10.
#   - Boleh 2-4 opsi; kosongkan kolom opsi yang tidak dipakai, kolom kunci tetap di posisi ke-6.
#   - Teks yang mengandung titik koma diapit tanda kutip ganda: "teks; lanjutan".
#   - Benar/Salah dan pilihan ganda boleh dicampur dalam satu file.
#
# KAIDAH MUTU SOAL (agar tidak bisa ditebak):
#   1. Panjang keempat opsi setara (selisih maksimal ±20%). Kunci JANGAN selalu opsi terpanjang atau terlengkap.
#   2. Sebar posisi kunci: A, B, C, D masing-masing ±25%, tanpa pola berurutan.
#      Soal lebih dari satu jawaban: variasikan jumlah kunci (2 atau 3) dan jangan selalu
#      opsi-opsi terpanjang yang menjadi kunci.
#      B/S + alasan: seimbangkan B dan S, sebar posisi kunci alasan A-D.
#   3. Pengecoh masuk akal: miskonsepsi yang nyata, bukan pernyataan absurd.
#   4. Hindari kata mutlak (selalu, tidak pernah, mustahil) hanya pada pengecoh.
#   5. Benar/Salah: jumlah B dan S seimbang; hindari kata mutlak sebagai petunjuk jawaban S.
#   6. Penjelasan singkat menyebut dasar (bab/subbab/pasal), tampil setelah soal ditutup.
#   7. Setiap soal berdiri sendiri: jangan merujuk "soal sebelumnya" atau "kasus di atas",
#      karena soal bisa diambil acak (Jumlah soal, rotasi, tugas mandiri) dan urutannya diacak.
#   8. Untuk rotasi atau tugas mandiri, siapkan bank 3-4 kali jumlah soal per sesi
#      (mis. 40 soal untuk 10 soal per sesi) dengan tingkat kesulitan merata.
#
# CONTOH (hapus tanda # di depan untuk memakainya):
# Fungsi hash mengenkripsi isi transaksi.;S;Salah. Hash menjaga integritas, bukan kerahasiaan.;10
# Finalitas pada Proof of Work bersifat;Langsung final setelah satu blok ditambang;Probabilistik dan makin kuat seiring blok baru;Ditentukan oleh suara mayoritas validator;Final setelah disahkan oleh pengembang inti;B;Peluang pembatalan menurun seiring bertambahnya blok.;20
# Smart contract yang sudah di-deploy di Ethereum dapat diubah pengembangnya kapan saja.;S;Kode di blockchain bersifat immutable, perubahan butuh pola proxy yang dirancang sejak awal;Pengembang memegang kunci admin bawaan pada setiap kontrak;Node validator dapat menolak versi kontrak lama;Kode kontrak tersimpan di server pengembang;A;Bytecode kontrak tidak bisa diubah setelah deploy.;30
# Sifat yang dijaga fungsi hash kriptografis adalah;Tahan tabrakan;Dapat dibalik dengan kunci privat;Keluaran berubah besar bila masukan berubah sedikit;Panjang keluaran mengikuti panjang masukan;AC;Hash tahan tabrakan dan berefek longsoran, tetapi tidak dapat dibalik dan panjangnya tetap.;25
soal;A;B;C;D;kunci;penjelasan;waktu
`;

/* ---------- Prompt AI untuk membuat soal (unduh sebagai .md) ---------- */
export const PROMPT = `# Prompt untuk membuat soal Kuis Live di chat lain

Salin teks di bawah ke chat baru, lalu lampirkan bab/materi sumbernya.

---

Buatkan soal post-test untuk aplikasi Kuis Live dari materi terlampir: [JUMLAH] soal [Benar/Salah | Benar/Salah + alasan | pilihan ganda 4 opsi | pilihan ganda lebih dari satu jawaban | campuran], tingkat [pemahaman/penerapan kasus], untuk mahasiswa S1 Ilmu Hukum.

Format keluaran: satu blok kode CSV, pemisah titik koma, tanpa teks lain di dalam blok. Baris pertama adalah judul kolom.
- Benar/Salah: \`pernyataan;B atau S;penjelasan;waktu\`
- Pilihan ganda: \`soal;opsi A;opsi B;opsi C;opsi D;kunci A-D;penjelasan;waktu\`
- Benar/Salah + alasan: \`pernyataan;B atau S;alasan A;alasan B;alasan C;alasan D;kunci alasan A-D;penjelasan;waktu\`. Alasan yang benar menjelaskan mengapa pernyataan itu B atau S; pengecoh berupa alasan yang keliru atau mendukung jawaban B/S yang salah. Sertakan alasan pengecoh yang "terdengar benar" agar mahasiswa yang hanya menebak B/S gugur.
- Pilihan ganda lebih dari satu jawaban: format sama, kolom kunci berisi semua huruf kunci tanpa spasi (mis. \`AC\` atau \`ABD\`). Wajib minimal satu pengecoh. Kalimat soal memberi tahu bahwa jawaban bisa lebih dari satu, tanpa menyebut jumlahnya.
- Kolom waktu dalam detik (5–300): sekitar 10 untuk Benar/Salah pendek, 20 untuk pilihan ganda biasa, 30 untuk soal kasus. Boleh dikosongkan.
- Teks yang mengandung titik koma diapit tanda kutip ganda.

Kaidah mutu (wajib, periksa ulang sebelum menjawab):
1. Keempat opsi memiliki panjang setara (selisih maksimal ±20% jumlah karakter). Kunci TIDAK boleh menjadi opsi terpanjang atau paling lengkap secara sistematis; pada kurang dari sepertiga soal kunci boleh menjadi opsi terpanjang.
2. Posisi kunci tersebar merata (A, B, C, D masing-masing ±25%), tanpa pola. Pada soal lebih dari satu jawaban, variasikan jumlah kunci (2 atau 3) dan kombinasinya; kunci tidak boleh secara sistematis menjadi opsi-opsi terpanjang.
3. Pengecoh berupa miskonsepsi yang masuk akal, setara gaya bahasanya dengan kunci, tidak absurd.
4. Kata mutlak (selalu, mustahil, sepenuhnya, otomatis) tidak hanya muncul pada pengecoh atau pada pernyataan bernilai S.
5. Benar/Salah (termasuk B/S + alasan): jumlah B dan S seimbang. Pada B/S + alasan, panjang keempat alasan setara dan posisi kunci alasan tersebar merata.
6. Penjelasan 1–2 kalimat, menyebut bab/subbab/pasal sumber. Jangan mengarang nomor pasal; tulis "perlu verifikasi" bila ragu.
7. Soal kasus diawali skenario singkat (maksimal 2 kalimat) agar terbaca dalam 15–20 detik.
8. Setiap soal berdiri sendiri: tidak merujuk soal lain ("soal sebelumnya", "kasus di atas"), karena aplikasi dapat mengambil soal secara acak dan mengacak urutannya.
9. Bila jumlah soal besar (bank untuk rotasi atau tugas mandiri), sebar tingkat kesulitan merata dan hindari dua soal yang menguji fakta yang sama persis.

Setelah blok CSV, tampilkan tabel ringkas: nomor soal, kunci, panjang karakter opsi A/B/C/D.

---

Setelah itu: simpan sebagai \`.csv\` (UTF-8), lalu di layar dosen klik **Impor file CSV**. Bila muncul peringatan ⚠ kunci terpanjang, minta AI menyetarakan panjang opsi pada soal yang disebut.
`;
