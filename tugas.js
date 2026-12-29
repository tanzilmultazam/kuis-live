// Layar mahasiswa untuk tugas mandiri (tugas.html?t={tid}). Lihat tasks.js untuk model data dan database.rules.json untuk penjaga.
import { connect, mode, TS } from "./db.js?v=10";
import { $, esc, show, SHAPES, keyFrac, maskLetters, fmtNum, rulesHtml } from "./common.js?v=23";
import { tx, tfWord, LOCALE } from "./i18n.js?v=5";

const db = await connect();
if (mode === "demo") $("#demoBanner").classList.remove("hidden");
const tid = new URLSearchParams(location.search).get("t") || "";
const uid = db.uid();
const now = () => Date.now() + db.serverOffset();
const P = (p) => `tasks/${tid}/${p}`;
const LS = `kuislive_task_${tid}`;
const fmt = (ms) => new Date(ms).toLocaleString(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const safeGet = async (p) => { try { return await db.get(p); } catch { return null; } };
const msg = (head, text) => { $("#msgHead").textContent = head; $("#msgText").innerHTML = text; show("t-msg"); };
const LET = ["A", "B", "C", "D"];

// Acak opsi per mahasiswa per soal, tetap sama bila halaman dimuat ulang (benih = kode + nomor soal).
function seeded(seed) { let h = 2166136261; for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; }; }
function permOf(n, seed) { const r = seeded(seed), a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

let meta = null, sub = null, order = [], tick = null, cur = null, warnedNim = "";

async function main() {
  if (!tid) return msg("⚠", tx("Link tugas tidak lengkap. Minta link yang benar kepada dosen."));
  meta = await safeGet(P("meta"));
  if (!meta) return msg("⚠", tx("Tugas tidak ditemukan. Mungkin sudah dihapus dosen."));
  $("#tTitle").textContent = meta.title;
  $("#tInfo").textContent = meta.mode === "ujian" ? tx("Ujian") : tx("Latihan");
  document.title = meta.title;
  document.querySelectorAll(".rulesBody").forEach((e) => (e.innerHTML = rulesHtml(meta.kinds || {}, { n: meta.n, mode: meta.mode })));
  sub = await safeGet(P(`subs/${uid}`));
  if (now() > meta.deadline) return showResult();
  if (now() < meta.openAt) {
    setTimeout(() => location.reload(), Math.min(meta.openAt - now() + 1500, 2 ** 31 - 1));
    return msg("🔒", tx`Tugas belum dibuka.<br>Dibuka: <b>${esc(fmt(meta.openAt))}</b>`);
  }
  if (sub) return resume();
  $("#nimIn").classList.toggle("hidden", meta.nim === false);
  $("#joinInfo").innerHTML = tx`${meta.n} soal, ${meta.mode === "ujian" ? tx("nilai keluar setelah deadline") : tx("kunci dan pembahasan tampil setelah tiap soal")}.<br>Deadline: <b>${esc(fmt(meta.deadline))}</b>`;
  show("t-join");
}

$("#btnJoin").onclick = async () => {
  const name = $("#nameIn").value.trim().replace(/\s+/g, " "), nim = meta.nim === false ? "" : $("#nimIn").value.trim();
  const err = name.length < 3 ? tx("Tulis nama lengkap.") : /\d/.test(name) ? tx("Nama tidak boleh berisi angka.") : meta.nim !== false && !/^\d{8,15}$/.test(nim) ? tx("NIM harus angka 8-15 digit.") : "";
  if (err) return ($("#joinMsg").textContent = err);
  $("#btnJoin").disabled = true; $("#joinMsg").textContent = "";
  try {
    if (nim) {
      // daftar peserta: allow/{nim} terbaca per NIM (null = tidak ada di daftar atau dosen belum mengimpor daftar)
      const listed = await safeGet(P(`allow/${nim}`));
      if (!listed && (meta.only || meta.listed)) {
        if (meta.only) throw new Error(tx`NIM ${nim} tidak ada di daftar peserta mata kuliah ini. Periksa lagi NIM Anda; bila sudah benar, hubungi dosen.`);
        if (warnedNim !== nim) { warnedNim = nim; throw new Error(tx`⚠ NIM ${nim} tidak ada di daftar peserta mata kuliah ini. Periksa lagi, mungkin salah ketik. Bila sudah benar, klik Masuk sekali lagi.`); }
      }
      const owner = await safeGet(P(`nims/${nim}`));
      if (owner && owner !== uid) throw new Error(tx("NIM ini sudah dipakai mengerjakan tugas ini. Hubungi dosen bila ini keliru."));
      if (!owner) await db.set(P(`nims/${nim}`), uid);
    }
    const total = meta.total, ids = permOf(total, uid + Math.random()).slice(0, meta.n);
    const pick = Object.fromEntries(ids.map((i, pos) => [i, pos]));
    const ab = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", rnd = crypto.getRandomValues(new Uint8Array(8));
    const code = [...rnd].map((x) => ab[x % ab.length]).join("");
    await db.set(P(`subs/${uid}`), { name, nim, pick, code, start: TS });
    localStorage.setItem(LS, code);
    sub = await safeGet(P(`subs/${uid}`)) || { name, nim, pick, code };
    resume();
  } catch (e) { $("#joinMsg").textContent = e.message || tx("Gagal masuk. Coba lagi."); $("#btnJoin").disabled = false; }
};

// B/S + alasan (q.lock): pilihan langkah 1 ada di tf/{uid}/{i} (sekali tulis); teks alasan di rs/{i} baru terbaca setelah itu
async function loadQ(i) {
  const q = await safeGet(P(`qs/${i}`)); if (!q || !q.lock) return q;
  q.pick = await safeGet(P(`tf/${uid}/${i}`));
  if (q.pick != null || now() > meta.deadline) q.options = await safeGet(P(`rs/${i}`));
  return q;
}

async function resume() {
  clearInterval(tick);
  if (sub.code) localStorage.setItem(LS, sub.code);
  order = Object.entries(sub.pick || {}).map(([i, pos]) => ({ i, pos: Number(pos) })).filter((x) => x.pos < meta.n).sort((a, b) => a.pos - b.pos);
  const opens = (await safeGet(P(`opens/${uid}`))) || {}, answers = (await safeGet(P(`answers/${uid}`))) || {};
  for (const [k, x] of order.entries()) {
    const a = answers[x.i];
    if (a && !a.draft) continue;
    if (opens[x.i]) {
      const q = await loadQ(x.i);
      if (q && now() < opens[x.i] + q.lim * 1000) return openQuestion(k, x.i, q, opens[x.i], a ? a.c : 0);
      continue; // waktu soal ini sudah habis (draf pilihan yang tersimpan tetap dinilai)
    }
    if (now() > meta.deadline) break;
    $("#readyNum").textContent = tx`Soal ${k + 1} dari ${order.length}`;
    $("#readyText").textContent = k === 0 ? tx("Siap? Setiap soal punya batas waktu.") : tx("Lanjut ke soal berikutnya.");
    $("#btnOpen").disabled = false;
    $("#btnOpen").onclick = async () => {
      $("#btnOpen").disabled = true;
      try {
        await db.set(P(`opens/${uid}/${x.i}`), TS);
        const at = await safeGet(P(`opens/${uid}/${x.i}`)), q = await loadQ(x.i);
        if (!q) throw new Error();
        openQuestion(k, x.i, q, at || now());
      } catch { msg("⚠", tx("Soal tidak bisa dibuka (mungkin deadline sudah lewat). Muat ulang halaman.")); }
    };
    return show("t-ready");
  }
  finish();
}

function openQuestion(k, i, q, at, saved = 0) {
  cur = { i, q, at, done: false, saved, pending: 0, chain: Promise.resolve(), tf: !q.tfr ? null : q.lock ? q.options ? q.pick : null : getTf(i) };
  $("#qNum").textContent = tx`Soal ${k + 1} dari ${order.length}`;
  $("#qText").textContent = q.text;
  const box = $("#qBtns");
  // B/S + alasan: langkah 1 BENAR/SALAH (terkunci begitu diklik), langkah 2 alasan. Pilihan bertahan bila halaman dimuat ulang.
  const draw = () => {
    const opts = q.tf ? ["BENAR", "SALAH"].map(tfWord) : Object.values(q.options || {});
    const perm = q.tf ? [0, 1] : permOf(opts.length, (sub.code || uid) + ":" + i);
    const step1 = q.tfr && cur.tf == null;
    box.className = "pbtns n" + (step1 ? 2 : opts.length) + (q.tf || step1 ? "" : " withtext");
    $("#qMulti").classList.toggle("hidden", !q.multi && !q.tfr);
    $("#qMulti").textContent = step1 ? tx("Langkah 1 dari 2: pilih BENAR atau SALAH. Pilihan langsung terkunci saat diklik.")
      : q.tfr ? tx`Langkah 2 dari 2: Anda memilih ${tfWord(["BENAR", "SALAH"][cur.tf])}. Pilih alasannya; jawaban langsung terkunci.`
      : tx("Jawaban bisa lebih dari satu. Pilih semua yang benar; pilihan tersimpan otomatis dan terkunci saat waktu habis. Tekan Lanjut hanya bila tidak ingin menunggu. Pilihan salah mengurangi nilai.");
    $("#qTf").classList.toggle("hidden", !q.tfr || step1);
    $("#qTf").innerHTML = q.tfr && !step1 ? ["BENAR", "SALAH"].map((w, t) => `<span class="tfchip tb${t}${t === cur.tf ? " on" : ""}">${t === cur.tf ? "🔒 " : ""}${tfWord(w)}</span>`).join("") : "";
    $("#qSend").classList.toggle("hidden", !q.multi); $("#qSend").disabled = !cur.saved;
    $("#qSaved").classList.toggle("hidden", !q.multi);
    box.innerHTML = step1 ? ["BENAR", "SALAH"].map((w, t) => `<button class="pbtn tfb tb${t}" data-t="${t}"><span>${tfWord(w)}</span></button>`).join("")
      : perm.map((orig, pos) => `<button class="pbtn c${pos}${q.multi && cur.saved & (1 << orig) ? " picked" : ""}" data-c="${orig}"><span>${SHAPES[pos]} ${q.tf ? opts[orig] : LET[pos]}</span>${q.tf ? "" : `<span class="otext">${esc(opts[orig])}</span>`}</button>`).join("");
  };
  cur.draw = draw; draw(); if (q.multi) paintSaved(cur);
  show("t-q");
  const end = at + q.lim * 1000;
  const paint = () => {
    const left = Math.max(0, end - now());
    $("#qCount").textContent = Math.ceil(left / 1000);
    if (left <= 0 && !cur.done) { clearInterval(tick); if (q.multi && pickedMask()) return lockMulti(); cur.done = true; timeUp(); }
  };
  clearInterval(tick); tick = setInterval(paint, 250); paint();
}

// lebih dari satu jawaban: tombol menjadi pilihan (bitmask indeks asli opsi). Tiap klik disimpan sebagai draf
// {c, at, draft: true} yang boleh diganti sampai waktu habis; lockMulti() menulisnya sebagai jawaban akhir (tanpa draft).
// Draf yang tidak sempat dikunci (halaman ditutup, sinyal putus) tetap dinilai. Latihan: kunci tidak terbaca selama masih draf.
const pickedMask = () => [...document.querySelectorAll("#qBtns .picked[data-c]")].reduce((m, b) => m | (1 << Number(b.dataset.c)), 0);
// Tugas lama (dibuat sebelum penguncian di server, tanpa q.lock): pilihan langkah 1 hanya dikunci di perangkat
const TFK = "kuislive_tugas_tf";
function getTf(i) { try { const v = JSON.parse(localStorage.getItem(TFK) || "null"); return v && v.k === `${tid}/${uid}/${i}` ? v.t : null; } catch { return null; } }
function setTf(i, t) { try { localStorage.setItem(TFK, JSON.stringify({ k: `${tid}/${uid}/${i}`, t })); } catch {} }
const posLetters = (m) => [...document.querySelectorAll("#qBtns [data-c]")].map((b, pos) => (m & (1 << Number(b.dataset.c)) ? LET[pos] : "")).filter(Boolean).join(", ");
function paintSaved(c, text) {
  if (cur !== c) return;
  const l = posLetters(c.saved);
  $("#qSaved").textContent = text || (c.pending ? tx("Menyimpan...") : c.failed ? (l ? tx`Perubahan terakhir gagal disimpan. Yang tersimpan: ${l}` : tx("Gagal menyimpan. Coba klik lagi.")) : l ? tx`✔ Tersimpan: ${l}. Masih bisa diubah.` : tx("Belum ada pilihan."));
}
function saveDraft(c, mask) {
  c.pending++; paintSaved(c);
  c.chain = db.set(P(`answers/${uid}/${c.i}`), mask ? { c: mask, at: TS, draft: true } : null)
    .then(() => { c.saved = mask; c.failed = false; }, () => { c.failed = true; }).then(() => { c.pending--; paintSaved(c); });
}
async function lockMulti() {
  const c = cur, mask = pickedMask(); if (!mask || c.done) return;
  c.done = true; clearInterval(tick); box(false); paintSaved(c, tx("Mengunci jawaban..."));
  await Promise.race([c.chain, new Promise((r) => setTimeout(r, 1200))]);
  const path = P(`answers/${uid}/${c.i}`), a = c.pending ? null : await safeGet(path);
  let ok = false;
  if (a && a.c === mask) { try { await db.set(path, { c: mask, at: a.at }); ok = true; } catch {} } // waktu = perubahan terakhir
  if (!ok) { try { await db.set(path, { c: mask, at: TS }); ok = true; } catch {} }
  if (ok) return afterAnswer(c, mask);
  if (c.saved) return feedback("⌛", tx`Waktu habis. Yang dinilai: pilihan terakhir yang tersimpan (${posLetters(c.saved)}).`, "");
  feedback("⌛", tx("Waktu habis, jawaban tidak tercatat."), "");
}
$("#qSend").onclick = () => { if (cur && !cur.done && cur.q.multi) lockMulti(); };
async function lockTf(v) {
  const c = cur;
  if (c.q.lock) {
    box(false);
    try { await db.set(P(`tf/${uid}/${c.i}`), v); } catch { v = await safeGet(P(`tf/${uid}/${c.i}`)); } // gagal: mungkin sudah terkunci dari tab lain
    const rs = v == null ? null : await safeGet(P(`rs/${c.i}`));
    if (cur !== c || c.done) return;
    if (!rs) { box(true); c.draw(); $("#qMulti").textContent = tx("Gagal kirim (waktu habis?)"); return; }
    c.q.options = rs;
  } else setTf(c.i, v);
  c.tf = v; c.draw();
}
$("#qBtns").onclick = async (e) => {
  const b = e.target.closest("[data-c],[data-t]"); if (!b || !cur || cur.done) return;
  if (b.dataset.t != null) { document.querySelectorAll("#qBtns .tfb").forEach((x) => x.classList.toggle("picked", x === b)); return lockTf(Number(b.dataset.t)); }
  if (cur.q.tfr) return submit(cur.tf * 4 + Number(b.dataset.c)); // kode = B/S × 4 + indeks asli alasan
  if (cur.q.multi) { b.classList.toggle("picked"); const m = pickedMask(); $("#qSend").disabled = !m; return saveDraft(cur, m); }
  submit(Number(b.dataset.c));
};
async function submit(c) {
  cur.done = true; clearInterval(tick);
  box(false);
  const me = cur;
  try { await db.set(P(`answers/${uid}/${me.i}`), { c, at: TS }); }
  catch { return feedback("⌛", tx("Waktu habis, jawaban tidak tercatat."), ""); }
  afterAnswer(me, c);
}
async function afterAnswer({ i, q }, c) {
  if (meta.mode !== "latihan") return resume();
  const key = await safeGet(P(`keys/${i}`));
  if (!key) return resume();
  const f = keyFrac(c, key, q.tf ? 2 : Object.keys(q.options || {}).length);
  const gugur = q.tfr && f < 1 && (c >> 2) === (key.c >> 2);
  feedback(f === 1 ? "✔" : f > 0 ? "½" : "✖", f === 1 ? tx("Benar.") : tx`${f > 0 ? tx`Sebagian benar (nilai ${fmtNum(f)}).` : gugur ? tx("BENAR/SALAH sudah tepat, tetapi alasannya salah, sehingga jawaban gugur.") : tx("Kurang tepat.")} Jawaban yang benar: <b>${esc(labelOf(q, key))}</b>`, key.expl || "");
}
const optText = (q, x) => (q.tf ? tfWord(["BENAR", "SALAH"][x]) : Object.values(q.options || {})[x]);
const labelOf = (q, k) => k == null ? "-" : q.tfr ? tx`${tfWord(["BENAR", "SALAH"][k.c >> 2])}, alasan: ${Object.values(q.options || {})[k.c & 3]}` : k.multi ? Object.values(q.options || {}).filter((_, j) => k.c & (1 << j)).join(" + ") : optText(q, k.c);
const box = (on) => { document.querySelectorAll("#qBtns button").forEach((x) => (x.disabled = !on)); $("#qSend").disabled = true; };
function timeUp() { box(false); feedback("⌛", tx("Waktu habis untuk soal ini."), ""); }
function feedback(head, text, expl) {
  $("#fbHead").textContent = head; $("#fbText").innerHTML = text; $("#fbExpl").textContent = expl;
  $("#btnNextQ").onclick = () => resume();
  show("t-fb");
}

async function finish() {
  clearInterval(tick);
  try { if (!(await safeGet(P(`fin/${uid}`)))) await db.set(P(`fin/${uid}`), TS); } catch {}
  const code = sub.code || localStorage.getItem(LS) || "";
  $("#doneCode").innerHTML = code ? tx`Kode cek nilai Anda: <b style="font-size:1.4rem;letter-spacing:2px">${esc(code)}</b><br><span class="muted">Simpan kode ini untuk melihat nilai dari perangkat lain.</span>` : "";
  if (meta.mode === "latihan") {
    const answers = (await safeGet(P(`answers/${uid}`))) || {};
    let ok = 0;
    for (const x of order) if (answers[x.i]) { const k = await safeGet(P(`keys/${x.i}`)); const q = await safeGet(P(`qs/${x.i}`)); ok += keyFrac(answers[x.i].c, k, q && q.options ? Object.keys(q.options).length : 4); }
    $("#doneHead").textContent = Math.round(ok / order.length * 100);
    $("#doneText").innerHTML = tx`Latihan selesai. Benar <b>${fmtNum(ok)}</b> dari ${order.length} soal.`;
  } else {
    $("#doneHead").textContent = "✔";
    $("#doneText").innerHTML = tx`Jawaban tersimpan. Nilai keluar setelah deadline (<b>${esc(fmt(meta.deadline))}</b>). Buka link ini lagi setelah itu untuk melihat nilai.`;
  }
  show("t-done");
}

async function showResult() {
  const code = localStorage.getItem(LS) || (sub && sub.code) || "";
  const r = (await safeGet(P(`results/${uid}`))) || (code ? await safeGet(P(`byCode/${code}`)) : null);
  if (r) return renderResult(r);
  $("#checkText").innerHTML = tx`Tugas sudah ditutup (deadline ${esc(fmt(meta.deadline))}).<br>` +
    (sub ? tx("Nilai Anda sedang diproses dosen. Coba buka lagi nanti.") : tx("Untuk melihat nilai dari perangkat lain, masukkan kode cek nilai yang tampil saat Anda selesai mengerjakan."));
  show("t-check");
}
async function renderResult(r) {
  $("#doneHead").textContent = r.nilai;
  $("#doneText").innerHTML = tx`${esc(r.name)}<br>Benar <b>${fmtNum(r.correct)}</b> dari ${r.n} soal.`;
  $("#doneCode").innerHTML = "";
  if (meta.reveal && sub) { // kunci + pembahasan setelah deadline
    const answers = (await safeGet(P(`answers/${uid}`))) || {};
    const ord = Object.entries(sub.pick || {}).map(([i, pos]) => ({ i, pos: Number(pos) })).filter((x) => x.pos < meta.n).sort((a, b) => a.pos - b.pos);
    const rows = [];
    for (const [k, x] of ord.entries()) {
      const q = await loadQ(x.i), key = await safeGet(P(`keys/${x.i}`)); if (!q || !key) continue;
      const a = answers[x.i], f = a ? keyFrac(a.c, key, q.tf ? 2 : Object.keys(q.options || {}).length) : 0;
      rows.push(tx`<div style="text-align:left;margin:10px 0"><b>${k + 1}.</b> ${esc(q.text)}<br>Jawaban Anda: ${esc(a ? labelOf(q, { c: a.c, multi: key.multi }) : "-")} ${f === 1 ? "✔" : f > 0 ? "½" : "✖"}<br>Kunci: <b>${esc(labelOf(q, key))}</b>${key.expl ? `<div class="muted">${esc(key.expl)}</div>` : ""}</div>`);
    }
    $("#doneCode").innerHTML = rows.join("");
  }
  show("t-done");
}
$("#btnCheck").onclick = async () => {
  const code = $("#codeIn").value.trim().toUpperCase(); if (!code) return;
  const r = await safeGet(P(`byCode/${code}`));
  if (!r) return ($("#checkMsg").textContent = tx("Kode tidak ditemukan, atau nilai belum diproses dosen."));
  localStorage.setItem(LS, code); renderResult(r);
};

main();
