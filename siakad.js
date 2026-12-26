// Isi file nilai SIAKAD UMSIDA (xlsx unduhan SIAKAD) dari rekap nilai Kuis Live.
// Prinsip: file diunggah balik ke SIAKAD, jadi struktur harus utuh. Kita hanya mengganti nilai <v> pada sel input
// yang dipilih (tidak terkunci, tanpa rumus), lalu menghitung ulang nilai tersimpan sel rumus (nilai terbobot,
// nilai akhir, huruf). Semua proses di browser; file tidak dikirim ke mana pun.
// Pemetaan kuis -> kolom disimpan di rekap/{id}/siakad/{kunciKolom} = true (nilai dari jumlah benar) atau "poin"
// (nilai dari poin, termasuk kecepatan), mis. "Quiz|CPMK0146". Cara nilai berlaku per kolom.
import { $, esc } from "./common.js?v=23";
import { tx, dec } from "./i18n.js?v=5";

export const MIN_NILAI = 5;
// cara nilai satu kolom: "poin" bila salah satu kuis yang dicentang ditandai poin
export const colMode = (sessions, key) => sessions.some((s) => s.siakad && s.siakad[key] === "poin") ? "poin" : "benar";
// nilai 0-100 satu kuis untuk satu mahasiswa. Poin maksimum 1000 per soal (lihat points() di common.js).
const nilaiOf = (cell, s, mode) => mode === "poin" ? Math.min(100, (cell.score || 0) / ((s.nQ || 1) * 1000) * 100) : (cell.nilai || 0); // SIAKAD tidak menerima 0; absen atau nilai < 5 diisi 5

/* ---------- ZIP minimal (baca/tulis), tanpa pustaka luar ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());

export function readZip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = u8.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error(tx("Bukan file xlsx yang valid."));
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const entries = [];
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error(tx("Struktur xlsx rusak."));
    const method = dv.getUint16(p + 10, true), time = dv.getUint16(p + 12, true), date = dv.getUint16(p + 14, true);
    const crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const nameBytes = u8.slice(p + 46, p + 46 + nl), name = new TextDecoder().decode(nameBytes);
    const ds = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    entries.push({ name, nameBytes, method, time, date, crc, csize, usize, raw: u8.slice(ds, ds + csize) });
    p += 46 + nl + xl + cl;
  }
  return entries;
}
export async function zipText(entry) {
  const data = entry.method === 0 ? entry.raw : entry.method === 8 ? await pipe(entry.raw, new DecompressionStream("deflate-raw")) : null;
  if (!data) throw new Error(tx("Kompresi xlsx tidak dikenal."));
  return new TextDecoder().decode(data);
}
export async function setZipText(entry, text) {
  const data = new TextEncoder().encode(text);
  entry.crc = crc32(data); entry.usize = data.length; entry.method = 8;
  entry.raw = await pipe(data, new CompressionStream("deflate-raw")); entry.csize = entry.raw.length;
}
export function writeZip(entries) {
  const parts = [], central = []; let off = 0;
  for (const e of entries) {
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0, true); h.setUint16(8, e.method, true);
    h.setUint16(10, e.time, true); h.setUint16(12, e.date, true); h.setUint32(14, e.crc, true);
    h.setUint32(18, e.csize, true); h.setUint32(22, e.usize, true); h.setUint16(26, e.nameBytes.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), e.nameBytes, e.raw);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0, true); c.setUint16(10, e.method, true);
    c.setUint16(12, e.time, true); c.setUint16(14, e.date, true); c.setUint32(16, e.crc, true); c.setUint32(20, e.csize, true); c.setUint32(24, e.usize, true);
    c.setUint16(28, e.nameBytes.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), e.nameBytes);
    off += 30 + e.nameBytes.length + e.csize;
  }
  const cSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

/* ---------- Lembar SIAKAD ---------- */
const unx = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const colNum = (L) => [...L].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
const textOf = (xml) => unx([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));

const colName = (n) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
// Geser rujukan sel relatif (tanpa $) sebesar dr baris dan dc kolom; teks dalam tanda kutip tidak disentuh.
export function shiftFormula(f, dr, dc) {
  return f.split(/("[^"]*")/).map((part, i) => i % 2 ? part : part.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g,
    (m, ca, c, ra, r) => `${ca}${ca ? c : colName(colNum(c) + dc)}${ra}${ra ? r : Number(r) + dr}`)).join("");
}

function parseCells(sheet, shared) {
  const cells = {}, masters = {};
  for (const m of sheet.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, row, attrs, inner = ""] = m;
    const t = (attrs.match(/\st="(\w+)"/) || [])[1], s = Number((attrs.match(/\ss="(\d+)"/) || [])[1] || 0);
    const fm = inner.match(/<f([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/), v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    let f = fm && fm[2] ? fm[2] : undefined;
    // rumus bersama (Excel): ditulis lengkap di sel induk, sel lain hanya <f t="shared" si="N"/>
    const si = fm && /t="shared"/.test(fm[1]) ? (fm[1].match(/si="(\d+)"/) || [])[1] : undefined;
    if (si !== undefined) {
      if (f) masters[si] = { f: unx(f), col, row: Number(row) };
      else if (masters[si]) f = shiftFormula(masters[si].f, Number(row) - masters[si].row, colNum(col) - colNum(masters[si].col));
    }
    let val = v === undefined ? (t === "inlineStr" ? textOf(inner) : null) : t === "s" ? shared[Number(v)] : t === "str" || t === "e" ? unx(v) : t === "b" ? v === "1" : Number(v);
    cells[col + row] = { col, row: Number(row), s, f: f ? (si !== undefined && !(fm && fm[2]) ? f : unx(f)) : null, val };
  }
  return cells;
}

// Kunci kolom: label kelompok di baris judul (sebelum " (") + "|" + kode CPMK bila ada.
export async function loadSiakad(buf) {
  const entries = readZip(buf);
  const get = (n) => entries.find((e) => e.name === n);
  const wb = await zipText(get("xl/workbook.xml"));
  const rels = await zipText(get("xl/_rels/workbook.xml.rels"));
  const rid = (wb.match(/<sheet [^>]*r:id="(\w+)"/) || [])[1];
  const target = (rels.match(new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*>`)) || [""])[0].match(/Target="([^"]+)"/);
  const sheetName = "xl/" + (target ? target[1].replace(/^\/?xl\//, "").replace(/^\//, "") : "worksheets/sheet1.xml");
  const ssE = get("xl/sharedStrings.xml");
  const shared = ssE ? [...(await zipText(ssE)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1])) : [];
  const styles = get("xl/styles.xml") ? await zipText(get("xl/styles.xml")) : "";
  const xfs = [...((styles.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "").matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]);
  const locked = (s) => !/<protection[^>]*locked="(0|false)"/.test(xfs[s] || "");
  const sheet = await zipText(get(sheetName));
  const cells = parseCells(sheet, shared);

  const hdr = Object.values(cells).find((c) => c.col === "A" && String(c.val).trim().toUpperCase() === "NIM");
  if (!hdr) throw new Error(tx("Kolom NIM tidak ditemukan. Gunakan file nilai yang diunduh dari SIAKAD."));
  const H = hdr.row;
  const merges = [...sheet.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map((m) => ({ c1: colNum(m[1]), r1: +m[2], c2: colNum(m[3]), r2: +m[4], col: m[1] }));
  const at = (col, row) => cells[col + row];
  const groupLabel = (col) => {
    let c = at(col, H);
    if (!c || c.val == null || c.val === "") {
      const mg = merges.find((m) => m.r1 <= H && m.r2 >= H && m.c1 <= colNum(col) && m.c2 >= colNum(col));
      if (mg) c = at(mg.col, mg.r1);
    }
    return c && c.val != null ? String(c.val) : "";
  };
  const rows = [...new Set(Object.values(cells).filter((c) => c.row > H && c.col === "A" && /^\d{6,}$/.test(String(c.val ?? "").trim())).map((c) => c.row))].sort((a, b) => a - b);
  if (!rows.length) throw new Error(tx("Tidak ada baris mahasiswa (NIM) di file ini."));
  const first = rows[0];
  const cols = [];
  for (const c of Object.values(cells).filter((c) => c.row === first).sort((a, b) => colNum(a.col) - colNum(b.col))) {
    if (c.col === "A" || c.col === "B" || c.f) continue;
    const label = groupLabel(c.col).replace(/\s*\(.*$/, "").trim();
    if (!label) continue;
    let cp = "";
    for (let r = H + 1; r < first; r++) { const x = at(c.col, r); if (x && /CPMK/i.test(String(x.val))) { cp = String(x.val).replace(/\s*\(.*$/, "").trim(); break; } }
    cols.push({ col: c.col, label, cpmk: cp, key: (cp ? `${label}|${cp}` : label).replace(/[.#$\[\]\/]/g, "_"), locked: locked(c.s), group: groupLabel(c.col) });
  }
  const students = rows.map((r) => ({ row: r, nim: String(at("A", r).val).trim(), name: String(at("B", r) ? at("B", r).val ?? "" : "").trim() }));
  const title = Object.values(cells).filter((c) => c.row < H && typeof c.val === "string").map((c) => c.val).join(" · ");
  return { entries, sheetName, sheet, cells, cols, students, title, wbName: "xl/workbook.xml" };
}

/* ---------- Evaluator rumus sederhana (ROUND, IF, + - * /, perbandingan) ---------- */
// Token diperiksa ketat; rumus lain tidak dihitung (Excel/SIAKAD tetap menghitung ulang karena fullCalcOnLoad).
export function compileFormula(f) {
  const re = /\s*(?:([A-Z]{1,2}\d+)|(\d+(?:\.\d+)?)|(ROUND|IF)\(|("[^"]*")|(>=|<=|<>|[-+*/(),<>=]))/gy;
  let out = "", m, last = 0;
  re.lastIndex = 0;
  while (last < f.length && (m = re.exec(f))) {
    last = re.lastIndex;
    if (m[1]) out += `v("${m[1]}")`; else if (m[2]) out += m[2]; else if (m[3]) out += m[3] === "ROUND" ? "R(" : "I(";
    else if (m[4]) out += JSON.stringify(m[4].slice(1, -1)); else out += m[5] === "=" ? "===" : m[5] === "<>" ? "!==" : m[5];
  }
  if (f.slice(last).trim()) return null;
  try { return new Function("v", "R", "I", `return (${out});`); } catch { return null; }
}
const R = (x, d) => { const k = 10 ** d; return Math.round((x + Number.EPSILON) * k) / k; };
const I = (c, a, b) => (c ? a : b);

// Hitung semua sel rumus pada baris-baris mahasiswa, dengan nilai input pengganti `over` ({ "E8": 70 }).
export function evaluate(S, over) {
  const val = {};
  const fcells = Object.entries(S.cells).filter(([, c]) => c.f && S.students.some((s) => s.row === c.row));
  const fns = Object.fromEntries(fcells.map(([r, c]) => [r, compileFormula(c.f)]));
  const v = (r) => r in over ? over[r] : r in val ? val[r] : S.cells[r] ? (typeof S.cells[r].val === "number" ? S.cells[r].val : S.cells[r].val ?? 0) : 0;
  for (let pass = 0; pass < 4; pass++) for (const [r] of fcells) if (fns[r]) { try { val[r] = fns[r](v, R, I); } catch { /* biarkan */ } }
  return val;
}

/* ---------- Penghitungan nilai per kolom ---------- */
// sessions: rekap kuis satu mata kuliah; students: hasil matchStudents(sessions)
export function computeFill(S, sessions, students) {
  const byNim = new Map(students.filter((x) => x.nim).map((x) => [x.nim, x]));
  const active = S.cols.filter((c) => !c.locked && sessions.some((s) => s.siakad && s.siakad[c.key]));
  const over = {}, table = [];
  for (const st of S.students) {
    const x = byNim.get(st.nim), vals = {};
    for (const c of active) {
      const ss = sessions.filter((s) => s.siakad && s.siakad[c.key]), mode = colMode(sessions, c.key);
      const got = x ? ss.filter((s) => x.cells[s.id]) : [];
      const raw = /partisipasi/i.test(c.label) ? got.length / ss.length * 100 : got.reduce((a, s) => a + nilaiOf(x.cells[s.id], s, mode), 0) / ss.length;
      vals[c.col] = Math.max(MIN_NILAI, Math.round(raw));
      over[c.col + st.row] = vals[c.col];
    }
    table.push({ ...st, found: !!x, vals });
  }
  const res = evaluate(S, over);
  // huruf = sel rumus IF; nilai akhir = sel pertama yang dirujuk rumus huruf (mis. S8)
  const r0 = S.students[0].row, frow = Object.values(S.cells).filter((c) => c.f && c.row === r0);
  const g = frow.find((c) => /^\s*IF\(/.test(c.f));
  const gradeCol = g ? g.col : "";
  const finalCol = g ? (g.f.match(/([A-Z]{1,2})\d+/) || [])[1] : (frow[frow.length - 1] || {}).col;
  for (const t of table) { t.final = res[finalCol + t.row]; t.grade = gradeCol ? res[gradeCol + t.row] : ""; }
  const inSiakad = new Set(S.students.map((s) => s.nim));
  const outside = students.filter((x) => !x.nim || !inSiakad.has(x.nim));
  return { active, over, res, table, outside };
}

// Tulis nilai ke XML lembar, perbarui nilai rumus tersimpan, minta Excel menghitung ulang saat dibuka.
export async function buildFile(S, fill) {
  let sheet = S.sheet;
  const put = (ref, value, isStr) => {
    const re = new RegExp(`<c r="${ref}"([^>]*?)(\\/>|>([\\s\\S]*?)<\\/c>)`);
    sheet = sheet.replace(re, (all, attrs, _e, inner = "") => {
      const f = (inner.match(/<f[^>]*>[\s\S]*?<\/f>|<f[^>]*\/>/) || [""])[0];
      const a = attrs.replace(/\st="\w+"/, "") + (isStr ? ' t="str"' : "");
      const v = isStr ? String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;") : String(value);
      return `<c r="${ref}"${a}>${f}<v>${v}</v></c>`;
    });
  };
  for (const [ref, v] of Object.entries(fill.over)) put(ref, v, false);
  for (const [ref, v] of Object.entries(fill.res)) if (v !== undefined && v !== null && !Number.isNaN(v)) put(ref, v, typeof v === "string");
  const entries = S.entries.map((e) => ({ ...e }));
  await setZipText(entries.find((e) => e.name === S.sheetName), sheet);
  const wbE = entries.find((e) => e.name === S.wbName);
  let wb = await zipText(wbE);
  wb = /<calcPr\b/.test(wb) ? wb.replace(/<calcPr\b([^>]*?)\/?>/, (m, a) => `<calcPr${a.replace(/\sfullCalcOnLoad="\w+"/, "")} fullCalcOnLoad="1"/>`) : wb.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
  await setZipText(wbE, wb);
  return writeZip(entries);
}

/* ---------- UI (panel di dalam rekap) ---------- */
export function initSiakad(db, api) {
  let S = null, fileName = "", fill = null;
  const fmt = (n) => (n === undefined || n === null || Number.isNaN(n) ? "" : Number.isInteger(n) ? n : dec(n.toFixed(2)));
  function render() {
    const box = $("#skBody");
    if (!S) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    const ss = api.sessions(), course = api.course();
    $("#skFileInfo").textContent = tx`${fileName}: ${S.students.length} mahasiswa. ${S.title}`;
    if (!ss.length) { $("#skGrid").innerHTML = ""; $("#skPreview").innerHTML = ""; $("#skMsg").textContent = tx`Belum ada rekap kuis untuk "${course}". Pilih mata kuliah di atas.`; $("#skDownload").disabled = true; return; }
    const cols = S.cols.filter((c) => !/kehadiran/i.test(c.label));
    $("#skGrid").innerHTML = tx`<tr><th>Kuis (${esc(course)})</th>${cols.map((c) => `<th title="${esc(c.group)}">${esc(c.label)}${c.cpmk ? `<br><span class="muted">${esc(c.cpmk)}</span>` : ""}${c.locked ? tx`<br><span class="muted">terkunci</span>` : /partisipasi/i.test(c.label) ? "" : tx`<br><select class="skmode" data-k="${esc(c.key)}" title="Dasar nilai kolom ini"><option value="benar">jumlah benar</option><option value="poin" ${colMode(ss, c.key) === "poin" ? "selected" : ""}>poin (kecepatan)</option></select>`}</th>`).join("")}</tr>` +
      ss.map((s, i) => `<tr><td>K${i + 1} · ${esc(s.title)} <span class="muted">${esc(s.date || "")}</span></td>${cols.map((c) =>
        `<td style="text-align:center"><input type="checkbox" class="skmap" data-id="${esc(s.id)}" data-k="${esc(c.key)}" ${s.siakad && s.siakad[c.key] ? "checked" : ""} ${c.locked ? "disabled" : ""}></td>`).join("")}</tr>`).join("");
    fill = computeFill(S, ss, api.students());
    const act = fill.active;
    $("#skDownload").disabled = !act.length;
    if (!act.length) { $("#skPreview").innerHTML = ""; $("#skMsg").textContent = tx("Centang kuis untuk tiap kolom yang mau diisi. Kolom tanpa centang dibiarkan seperti aslinya."); return; }
    const miss = fill.table.filter((t) => !t.found).length;
    $("#skMsg").textContent = tx`Kolom yang diisi: ${act.map((c) => c.label + (c.cpmk ? " " + c.cpmk : "") + (colMode(ss, c.key) === "poin" ? tx(" (dari poin)") : "")).join(", ")}. Nilai = rata-rata kuis yang dicentang (tidak ikut = 0), dibulatkan, minimal ${MIN_NILAI}. Dasar nilai: jumlah benar (benar ÷ soal × 100); "poin" = poin ÷ (soal × 1000) × 100, jadi kecepatan ikut menentukan.` +
      (miss ? tx` ${miss} mahasiswa SIAKAD tidak ada di rekap (diisi ${MIN_NILAI}).` : "") +
      (fill.outside.length ? tx` ${fill.outside.length} peserta kuis tidak ada di file SIAKAD (cek NIM): ${fill.outside.slice(0, 8).map((x) => x.name + (x.nim ? " / " + x.nim : "")).join("; ")}${fill.outside.length > 8 ? "; ..." : ""}.` : "");
    $("#skPreview").innerHTML = tx`<tr><th>NIM</th><th>Nama</th>${act.map((c) => `<th>${esc(c.label)}${c.cpmk ? "<br>" + esc(c.cpmk) : ""}</th>`).join("")}<th>Nilai akhir</th><th>Huruf</th></tr>` +
      fill.table.map((t) => `<tr${t.found ? "" : ' class="muted"'}><td>${esc(t.nim)}</td><td>${esc(t.name)}${t.found ? "" : tx(" (tidak ada di rekap)")}</td>${act.map((c) => `<td>${t.vals[c.col]}</td>`).join("")}<td><b>${fmt(t.final)}</b></td><td>${esc(t.grade ?? "")}</td></tr>`).join("");
  }
  $("#skFile").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { S = await loadSiakad(await f.arrayBuffer()); fileName = f.name; render(); }
    catch (err) { S = null; render(); $("#skErr").textContent = tx("Gagal membaca file: ") + err.message; return; }
    $("#skErr").textContent = "";
  };
  $("#skGrid").onchange = async (e) => {
    const m = e.target.closest(".skmode");
    if (m) { // ganti dasar nilai untuk semua kuis yang dicentang di kolom ini
      const upd = {}, v = m.value === "poin" ? "poin" : true;
      for (const s of api.sessions()) if (s.siakad && s.siakad[m.dataset.k]) upd[`${s.id}/siakad/${m.dataset.k}`] = v;
      if (Object.keys(upd).length) await db.update("rekap", upd);
      else $("#skMsg").textContent = tx("Centang kuis untuk kolom ini dulu, lalu pilih dasar nilainya.");
      return;
    }
    const c = e.target.closest(".skmap"); if (!c) return;
    const mode = colMode(api.sessions(), c.dataset.k);
    await db.set(`rekap/${c.dataset.id}/siakad/${c.dataset.k}`, c.checked ? (mode === "poin" ? "poin" : true) : null);
  };
  $("#skDownload").onclick = async () => {
    if (!S || !fill || !fill.active.length) return;
    const blob = await buildFile(S, fill);
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fileName; a.click();
    $("#skMsg").textContent = tx`File "${fileName}" diunduh. Buka sekali di Excel untuk memeriksa, lalu unggah ke SIAKAD.`;
  };
  return { render };
}
