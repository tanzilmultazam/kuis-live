// Rekap nilai lintas kuis per mata kuliah.
// Data: rekap/{id} = {course, title, date: "YYYY-MM-DD", nQ, saved, rows: [{name, nim, score, correct, nilai, team}]}
// Hanya akun dosen yang diizinkan (lihat database.rules.json). Nama disimpan persis seperti yang ditulis mahasiswa saat kuis.
import { $, esc } from "./common.js?v=23";
import { tx, isEN, LOCALE } from "./i18n.js?v=5";
import { initSiakad, loadSiakad, setZipText, writeZip } from "./siakad.js?v=16";

/* ---------- Daftar peserta (roster) per mata kuliah ----------
 roster/{kunci mata kuliah} = {course, rows: {nim: nama}, updated, [teams: {nim: nomor kelompok}]}. Hanya dosen. */
export const courseKey = (c) => String(c || "").trim().toLowerCase().replace(/[.#$\[\]\/]/g, "_").slice(0, 120) || "_";
export function parseRosterText(text) {
  const out = {};
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const cells = line.split(/[;\t,]/).map((x) => x.replace(/^"|"$/g, "").trim()).filter(Boolean);
    const nim = cells.find((x) => /^\d{8,15}$/.test(x)); if (!nim) continue;
    out[nim] = cells.find((x) => x !== nim && /[a-z]/i.test(x)) || "";
  }
  return out;
}

// Daftar kelompok tetap: tiap baris berisi NIM dan nomor kelompok (1-50), mis. "242040100001;Ani;3" atau "242040100001;Kelompok 3".
export function parseTeamText(text) {
  const teams = {}, names = {};
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const cells = line.split(/[;\t,]/).map((x) => x.replace(/^"|"$/g, "").trim()).filter(Boolean);
    const nim = cells.find((x) => /^\d{8,15}$/.test(x)); if (!nim) continue;
    const t = cells.map((x) => (x === nim ? null : x.match(/^(?:kel(?:ompok)?\.?\s*|group\s*|k\s*)?(\d{1,2})$/i))).find(Boolean);
    const k = t && Number(t[1]); if (!k || k > 50) continue;
    teams[nim] = k;
    const nm = cells.find((x) => x !== nim && /[a-z]{2}/i.test(x) && !/^(kel|group\s*\d)/i.test(x)); if (nm) names[nim] = nm;
  }
  return { teams, names };
}

/* ---------- Pencocokan mahasiswa ---------- */
export function nimOf(name) {
  const runs = String(name).match(/\d{8,15}/g) || [];
  return runs.sort((a, b) => b.length - a.length)[0] || "";
}
export function namePart(name) {
  return String(name).replace(/\d+/g, " ").replace(/[\/_().,;:'’"\-|]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}
const displayName = (name) => String(name).replace(/\d{6,}/g, "").replace(/[\/_|(),]+\s*$/g, "").replace(/\s*[\/_|]\s*$/, "").replace(/\s+/g, " ").trim();

// sessions: [{id, date, title, nQ, rows}] (urut tanggal). Hasil: daftar mahasiswa dengan nilai per sesi.
export function matchStudents(sessions) {
  const entries = [];
  sessions.forEach((s) => Object.entries(s.rows || {}).filter(([, r]) => r).forEach(([k, r]) => entries.push({ s, k, r, nim: r.nim || nimOf(r.name), np: namePart(r.name) })));
  const np2nim = {};
  for (const e of entries) if (e.nim && e.np) (np2nim[e.np] = np2nim[e.np] || new Set()).add(e.nim);
  const map = new Map();
  for (const e of entries) {
    let key;
    if (e.r.key) key = e.r.key; // digabung manual oleh dosen
    else if (e.nim) key = "n:" + e.nim;
    else if (np2nim[e.np] && np2nim[e.np].size === 1) key = "n:" + [...np2nim[e.np]][0];
    else key = "s:" + e.np;
    if (!e.np && !e.nim) continue; // baris kosong
    const st = map.get(key) || { key, nim: key.startsWith("n:") ? key.slice(2) : "", names: new Set(), cells: {}, lastDate: "", refs: [], merged: false };
    st.names.add(e.r.name); st.refs.push([e.s.id, e.k, !!e.r.key]); if (e.r.key) st.merged = true;
    if (e.s.date >= st.lastDate) { st.lastDate = e.s.date; st.name = displayName(e.r.name) || e.r.name; }
    const prev = st.cells[e.s.id];
    if (!prev || (e.r.nilai || 0) > (prev.nilai || 0)) st.cells[e.s.id] = e.r; // masuk dua kali: ambil nilai tertinggi
    map.set(key, st);
  }
  const list = [...map.values()];
  const npCount = {};
  list.forEach((st) => { const k = namePart(st.name); npCount[k] = (npCount[k] || 0) + 1; });
  for (const st of list) {
    const got = sessions.filter((s) => st.cells[s.id]);
    st.attended = got.length;
    st.nVar = new Set([...st.names].map(namePart).filter(Boolean)).size;
    st.sumNilai = got.reduce((a, s) => a + (st.cells[s.id].nilai || 0), 0);
    st.avgAttended = got.length ? st.sumNilai / got.length : 0;
    st.avgAll = sessions.length ? st.sumNilai / sessions.length : 0;
    st.correct = got.reduce((a, s) => a + (st.cells[s.id].correct || 0), 0);
    st.nQ = got.reduce((a, s) => a + (s.nQ || 0), 0);
    st.score = got.reduce((a, s) => a + (st.cells[s.id].score || 0), 0);
    st.warn = !st.nim ? tx("Tanpa NIM: dicocokkan lewat nama") : npCount[namePart(st.name)] > 1 ? tx("Nama sama dengan baris lain; periksa NIM") : "";
  }
  // urut NIM (numerik); yang tanpa NIM di bawah, urut nama
  return list.sort((a, b) => (!a.nim - !b.nim) || (a.nim.length - b.nim.length) || a.nim.localeCompare(b.nim) || a.name.localeCompare(b.name, "id"));
}

/* ---------- Impor CSV hasil (format unduhan Kuis Live) ---------- */
export function parseHasilCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const split = (l) => l.split(";").map((x) => x.replace(/^"|"$/g, "").replace(/""/g, '"').trim());
  const head = split(lines[0] || "");
  const col = (id, en) => head.findIndex((h) => h === id || h === en); // unduhan bahasa Indonesia maupun Inggris
  const iName = col("Nama/NIM", "Name/Student ID"), iScore = col("Skor", "Score"), iCor = col("Jumlah benar", "Number correct"), iNil = col("Nilai 0-100", "Grade 0-100"), iTeam = col("Kelompok", "Group");
  if (iName < 0 || iNil < 0) throw new Error(tx("Bukan file hasil Kuis Live (kolom Nama/NIM dan Nilai 0-100 tidak ada)."));
  const nQ = head.filter((h) => /^S\d+$/.test(h)).length;
  const rows = [];
  for (const l of lines.slice(1)) {
    const c = split(l);
    if (!c[0] || !/^\d+$/.test(c[0])) break; // berhenti di baris KUNCI / rekap kelompok
    rows.push({ name: c[iName], nim: nimOf(c[iName]), score: Number(c[iScore]) || 0, correct: Number(String(c[iCor]).replace(",", ".")) || 0, nilai: Number(c[iNil]) || 0, ...(iTeam >= 0 && c[iTeam] ? { team: Number(c[iTeam]) } : {}) });
  }
  return { nQ, rows };
}

/* ---------- Excel sederhana (tanpa pustaka): satu sheet per tabel, teks inline ---------- */
export async function buildXlsx(sheets) {
  const x = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  const col = (n) => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const sheetXml = (rows) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    rows.map((r, i) => `<row r="${i + 1}">` + r.map((v, j) => v === "" || v == null ? "" : typeof v === "number" && isFinite(v) ? `<c r="${col(j)}${i + 1}"><v>${v}</v></c>`
      : `<c r="${col(j)}${i + 1}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`).join("") + "</row>").join("") + `</sheetData></worksheet>`;
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + `</Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
      sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + `</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") + `</Relationships>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows)]),
  ];
  const entries = [];
  for (const [name, text] of files) { const e = { name, nameBytes: new TextEncoder().encode(name), time: 0, date: 33 }; await setZipText(e, text); entries.push(e); }
  return writeZip(entries);
}

/* ---------- UI ---------- */
export function initRekap(db, TS, onChange) {
  let data = {}, roster = {}, roReady = false, unsubRo = null, unsub = null, savedId = null, sortKey = "nim", sortDir = 1;
  const sel = new Set(); // baris yang dicentang untuk digabung/dipisah
  // Urutan tabel rekap: klik judul kolom; klik lagi untuk membalik. Kosong/tidak ikut selalu di bawah.
  function sortStudents(list, ss) {
    const val = (x) => sortKey === "name" ? x.name.toLowerCase() : sortKey === "nim" ? (x.nim ? x.nim.padStart(15, "0") : null)
      : sortKey === "att" ? x.attended : sortKey === "avgA" ? x.avgAttended : sortKey === "avg0" ? x.avgAll
      : sortKey.startsWith("k:") ? (x.cells[sortKey.slice(2)] ? x.cells[sortKey.slice(2)].nilai || 0 : null) : null;
    return list.slice().sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va === null || vb === null) return (va === null) - (vb === null) || a.name.localeCompare(b.name, "id");
      const c = typeof va === "string" ? va.localeCompare(vb, "id") : va - vb;
      return c * sortDir || a.name.localeCompare(b.name, "id");
    });
  }
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fmtDate = (s) => s ? new Date(s + "T00:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "";
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  // mata kuliah: dari rekap dan dari daftar peserta (agar daftar yang baru diimpor tetap tampil walau belum ada kuis)
  const courses = () => [...new Set([...Object.values(data).map((r) => r.course), ...Object.values(roster).map((r) => r && r.course)].filter(Boolean))].sort((a, b) => a.localeCompare(b, "id"));
  const sessionsOf = (c) => Object.entries(data).filter(([, r]) => r.course === c).map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.saved || 0) - (b.saved || 0));
  const sk = initSiakad(db, { course: () => $("#rkCourse").value, sessions: () => sessionsOf($("#rkCourse").value), students: () => matchStudents(sessionsOf($("#rkCourse").value)) });
  const lastCourse = () => localStorage.getItem("kuislive_course") || "";

  function render() {
    const cs = courses();
    if (onChange) onChange();
    const cSel = $("#rkCourse"), cur = cSel.value || lastCourse();
    cSel.innerHTML = cs.length ? cs.map((c) => `<option ${c === cur ? "selected" : ""}>${esc(c)}</option>`).join("") : tx`<option value="">(belum ada rekap)</option>`;
    const c = cSel.value, ss = c ? sessionsOf(c) : [], ro = c ? rosterOf(c) : null;
    if (c && !$("#roCourse").value) { $("#roCourse").value = c; syncRo(); }
    sk.render();
    $("#mcFrom").textContent = c || "-"; $("#mcBox").classList.toggle("hidden", !c);
    $("#rkEmpty").classList.toggle("hidden", !!(ss.length || ro));
    $("#rkBody").classList.toggle("hidden", !(ss.length || ro));
    $("#rkSessWrap").classList.toggle("hidden", !ss.length);
    if (!ss.length && !ro) return;
    $("#rkSessions").innerHTML = tx`<tr><th>#</th><th>Tanggal</th><th>Kuis</th><th>Soal</th><th>Peserta</th><th></th></tr>` +
      ss.map((s, i) => tx`<tr><td>K${i + 1}</td><td>${fmtDate(s.date)}</td><td>${esc(s.title)}</td><td>${s.nQ}</td><td>${Object.values(s.rows || {}).filter(Boolean).length}</td>
        <td style="text-align:right"><button class="btn ghost" data-del="${s.id}">Hapus</button></td></tr>`).join("");
    const st = sortStudents(withRoster(matchStudents(ss), ro), ss);
    const nOut = ro ? st.filter((x) => x.nim && !ro[x.nim]).length : 0, nNever = st.filter((x) => x.never).length;
    $("#rkInfo").textContent = (ss.length ? tx`${st.length} mahasiswa dikenali dari ${ss.length} kuis. Nilai per kuis 0-100; kosong = tidak ikut.` : tx`Belum ada hasil kuis untuk ${c}; tabel berisi daftar peserta.`) +
      (ro ? tx` Daftar peserta: ${Object.keys(ro).length} terdaftar, ${nNever} belum pernah ikut${nOut ? tx`, ${nOut} NIM tidak terdaftar (⚠)` : ""}.` : tx(" Belum ada daftar peserta untuk mata kuliah ini."));
    const th = (key, label, title = "") => `<th class="sortable" data-sort="${key}" title="${esc(title || tx("Klik untuk mengurutkan"))}">${label}${sortKey === key ? (sortDir > 0 ? " ▲" : " ▼") : ""}</th>`;
    $("#rkMatrix").innerHTML = `<tr><th></th><th>No</th>${th("name", tx("Nama"))}${th("nim", tx("NIM"))}${ss.map((s, i) => th("k:" + s.id, "K" + (i + 1), `${s.title} · ${fmtDate(s.date)}`)).join("")}${th("att", tx("Ikut"))}${th("avgA", tx("Rata-rata (yang diikuti)"))}${th("avg0", tx("Rata-rata (absen = 0)"))}</tr>` +
      st.map((x, i) => `<tr><td><input type="checkbox" class="rksel" data-k="${esc(x.key)}" ${sel.has(x.key) ? "checked" : ""}></td><td>${i + 1}</td><td>${esc(x.name)}${x.merged ? tx` <span class="muted">(digabung)</span>` : ""}${x.nVar > 1 ? tx` <span class="muted" title="${esc([...x.names].join(" | "))}">(${x.nVar} variasi nama)</span>` : ""}${x.warn ? ` <span class="warnchip" title="${esc(x.warn)}">⚠</span>` : ""}${ro && x.nim && !ro[x.nim] ? tx` <span class="warnchip" title="NIM tidak ada di daftar peserta mata kuliah">⚠ tidak terdaftar</span>` : ""}${x.never ? tx` <span class="muted">(belum pernah ikut)</span>` : ""}</td><td>${esc(x.nim) || "-"}</td>` +
        ss.map((s) => `<td>${x.cells[s.id] ? x.cells[s.id].nilai : ""}</td>`).join("") +
        `<td>${x.attended}/${ss.length}</td><td><b>${x.avgAttended.toFixed(1)}</b></td><td>${x.avgAll.toFixed(1)}</td></tr>`).join("");
  }

  // Gabung / ganti nama mata kuliah: pindahkan rekap, daftar peserta (+kelompok), bank soal, dan tugas ke nama lain.
  // Contoh: "Kejahatan Teknologi Informasi" -> "Kejahatan Teknologi Informasi A1". Mahasiswa dicocokkan lagi lewat NIM.
  let mcPlan = null;
  async function planMerge(from, to) {
    const bank = (await db.get("bank")) || {}, tasks = (await db.get("tasks")) || {};
    return {
      from, to,
      rekap: Object.keys(data).filter((id) => data[id].course === from),
      bank: Object.keys(bank).filter((id) => bank[id] && bank[id].course === from),
      tasks: Object.keys(tasks).filter((id) => tasks[id] && tasks[id].meta && tasks[id].meta.course === from),
      roster: roster[courseKey(from)] || null,
    };
  }
  $("#mcTo").oninput = () => { mcPlan = null; $("#mcGo").textContent = tx("Periksa"); $("#mcMsg").textContent = ""; };
  $("#mcGo").onclick = async () => {
    const from = $("#rkCourse").value, to = $("#mcTo").value.trim().replace(/\s+/g, " ");
    if (!from) return;
    if (!to || to.length > 120) return ($("#mcMsg").textContent = tx("Tulis nama mata kuliah tujuan (maks. 120 huruf)."));
    if (to === from) return ($("#mcMsg").textContent = tx("Nama tujuan sama dengan nama sekarang."));
    if (!mcPlan || mcPlan.from !== from || mcPlan.to !== to) {
      $("#mcGo").disabled = true;
      try { mcPlan = await planMerge(from, to); } catch (e) { $("#mcMsg").textContent = "✖ " + (e.code || e.message); return; } finally { $("#mcGo").disabled = false; }
      const p = mcPlan, exists = courses().includes(to), toRo = roster[courseKey(to)];
      $("#mcMsg").textContent = tx`Akan dipindahkan dari "${from}" ke "${to}"${exists ? tx(" (sudah ada, data digabung)") : tx(" (nama baru)")}: ` +
        tx`${p.rekap.length} rekap kuis, ${p.bank.length} bank soal, ${p.tasks.length} tugas` +
        (p.roster ? tx`, daftar peserta ${Object.keys(p.roster.rows || {}).length} mahasiswa${toRo && courseKey(to) !== courseKey(from) ? tx` (digabung dengan ${Object.keys(toRo.rows || {}).length} yang sudah ada; nama di daftar tujuan dipakai bila NIM sama)` : ""}` : "") +
        tx`. Klik "Ya, pindahkan" untuk melanjutkan.`;
      $("#mcGo").textContent = tx("Ya, pindahkan");
      return;
    }
    const p = mcPlan; mcPlan = null; $("#mcGo").textContent = tx("Periksa"); $("#mcGo").disabled = true;
    try {
      for (const id of p.bank) await db.set(`bank/${id}/course`, to);
      for (const id of p.tasks) await db.set(`tasks/${id}/meta/course`, to);
      if (p.roster) {
        const kf = courseKey(from), kt = courseKey(to), old = kt === kf ? null : roster[kt];
        const rows = { ...(p.roster.rows || {}), ...((old && old.rows) || {}) }, teams = { ...(p.roster.teams || {}), ...((old && old.teams) || {}) };
        await db.set(`roster/${kt}`, { course: to, rows, updated: TS, ...(Object.keys(teams).length ? { teams } : {}) });
        if (kt !== kf) await db.set(`roster/${kf}`, null);
      }
      if (p.rekap.length) await db.update("rekap", Object.fromEntries(p.rekap.map((id) => [`${id}/course`, to])));
      localStorage.setItem("kuislive_course", to);
      if (localStorage.getItem("kuislive_bankcourse") === from) localStorage.setItem("kuislive_bankcourse", to);
      $("#rkCourse").value = to; $("#roCourse").value = to; $("#mcTo").value = "";
      render(); syncRo(); if (onChange) onChange();
      $("#mcMsg").textContent = tx`✔ Data "${from}" dipindahkan ke "${to}".`;
    } catch (e) { $("#mcMsg").textContent = tx("✖ Gagal sebagian: ") + (e.code || e.message) + tx(". Ulangi; data yang sudah pindah tidak terganggu."); }
    finally { $("#mcGo").disabled = false; }
  };

  // daftar peserta
  const rosterOf = (c) => { const r = roster[courseKey(c)]; return r && r.rows ? r.rows : null; };
  const teamsOf = (c) => { const r = roster[courseKey(c)]; return r && r.teams && Object.keys(r.teams).length ? r.teams : null; };
  function withRoster(list, ro) {
    if (!ro) return list;
    const have = new Set(list.map((x) => x.nim).filter(Boolean));
    for (const x of list) if (x.nim && ro[x.nim]) x.name = ro[x.nim]; // nama resmi dari daftar peserta
    const extra = Object.entries(ro).filter(([n]) => !have.has(n)).map(([nim, name]) => ({ key: "n:" + nim, nim, name, names: new Set([name]), cells: {}, refs: [],
      attended: 0, nVar: 1, sumNilai: 0, avgAttended: 0, avgAll: 0, correct: 0, nQ: 0, score: 0, warn: "", never: true, lastDate: "" }));
    return list.concat(extra);
  }
  const syncRo = () => {
    const c = $("#roCourse").value.trim(), r = rosterOf(c);
    const t = teamsOf(c), nT = t ? new Set(Object.values(t)).size : 0;
    $("#roSummary").textContent = r ? tx`(${c}: ${Object.keys(r).length} mahasiswa${t ? tx`, ${nT} kelompok` : ""})` : "";
    $("#roDel").disabled = !r; $("#roTeamDel").disabled = !t;
  };
  $("#roCourse").oninput = syncRo;
  // Bisa beberapa file sekaligus (mis. satu kelas terbagi di beberapa file SIAKAD); hasilnya digabung.
  // "Tambahkan ke daftar yang ada" mempertahankan daftar lama; bila tidak dicentang, daftar diganti.
  $("#roFile").onchange = async (e) => {
    const files = [...e.target.files], c = $("#roCourse").value.trim(); e.target.value = "";
    if (!files.length) return; if (!c) return ($("#roMsg").textContent = tx("Isi nama mata kuliah dulu, lalu pilih file."));
    const rows = {}, out = [];
    for (const f of files) {
      try {
        let r;
        if (/\.xlsx$/i.test(f.name)) { const S = await loadSiakad(await f.arrayBuffer()); r = Object.fromEntries(S.students.filter((x) => /^\d{8,15}$/.test(x.nim)).map((x) => [x.nim, x.name])); }
        else r = parseRosterText(await f.text());
        const n = Object.keys(r).length; if (!n) throw new Error(tx("tidak ada NIM 8-15 angka"));
        Object.assign(rows, r); out.push(`${f.name}: ${n}`);
      } catch (err) { out.push(`✖ ${f.name}: ${err.message}`); }
    }
    if (!Object.keys(rows).length) return ($("#roMsg").textContent = tx("✖ Tidak ada NIM 8-15 angka di file yang dipilih. ") + out.join("; "));
    try {
      const old = roster[courseKey(c)], add = $("#roAppend").checked && old && old.rows; // daftar kelompok yang sudah ada dipertahankan
      const all = add ? { ...old.rows, ...rows } : rows, nNew = add ? Object.keys(all).length - Object.keys(old.rows).length : 0;
      await db.set(`roster/${courseKey(c)}`, { course: c, rows: all, updated: TS, ...(old && old.teams ? { teams: old.teams } : {}) });
      $("#roMsg").textContent = tx`✔ Daftar peserta ${c}: ${Object.keys(all).length} mahasiswa` + (add ? tx` (${nNew} baru ditambahkan)` : "") + `. ${out.join("; ")}`;
    } catch (err) { $("#roMsg").textContent = "✖ " + (err.code || err.message); }
  };
  // Tambah satu mahasiswa tanpa file. Hanya menulis NIM itu, jadi daftar dan kelompok yang ada tidak tersentuh.
  let newRoArmed = ""; // mata kuliah tanpa daftar: minta klik kedua, agar salah ketik nama tidak membuat daftar baru
  $("#roAdd").onclick = async () => {
    const say = (t) => ($("#roMsg").textContent = t);
    const typed = $("#roCourse").value.trim(), k = courseKey(typed), old = roster[k], c = (old && old.course) || typed;
    const nim = $("#roNim").value.replace(/[\s.\-]/g, ""), name = $("#roName").value.trim().replace(/\s+/g, " ");
    if (!typed) return say(tx("Isi nama mata kuliah dulu."));
    if (!/^\d{8,15}$/.test(nim)) return say(tx("NIM harus angka 8-15 digit."));
    if (name.length < 3) return say(tx("Tulis nama lengkap."));
    if (/\d/.test(name)) return say(tx("Nama tidak boleh berisi angka."));
    const rows = (old && old.rows) || {};
    if (rows[nim]) return say(tx`NIM ${nim} sudah ada di daftar ${c} atas nama ${rows[nim]}. Tidak ada yang diubah.`);
    if (!old && newRoArmed !== k) { newRoArmed = k; return say(tx`Belum ada daftar peserta untuk "${c}". Periksa nama mata kuliahnya; bila memang ingin membuat daftar baru, klik Tambah mahasiswa sekali lagi.`); }
    newRoArmed = ""; $("#roAdd").disabled = true;
    try {
      const total = Object.keys({ ...rows, [nim]: name }).length;
      await db.update(`roster/${k}`, { course: c, updated: TS, [`rows/${nim}`]: name });
      say(tx`✔ ${name} (${nim}) ditambahkan ke daftar ${c}. Sekarang ${total} mahasiswa.`);
      $("#roNim").value = $("#roName").value = ""; $("#roNim").focus();
    } catch (err) { say("✖ " + (err.code || err.message)); }
    finally { $("#roAdd").disabled = false; }
  };
  $("#roNim").onkeydown = $("#roName").onkeydown = (e) => { if (e.key === "Enter") $("#roAdd").click(); };
  $("#roTeamFile").onchange = async (e) => {
    const f = e.target.files[0], c = $("#roCourse").value.trim(); e.target.value = "";
    if (!f) return; if (!c) return ($("#roMsg").textContent = tx("Isi nama mata kuliah dulu, lalu pilih file."));
    try {
      const { teams, names } = parseTeamText(await f.text());
      const n = Object.keys(teams).length; if (!n) throw new Error(tx("Tidak ada baris berisi NIM (8-15 angka) dan nomor kelompok (1-50)."));
      const old = roster[courseKey(c)], rows = { ...names, ...((old && old.rows) || {}) };
      await db.set(`roster/${courseKey(c)}`, { course: c, rows, updated: TS, teams });
      const nT = new Set(Object.values(teams)).size, miss = old && old.rows ? Object.keys(old.rows).filter((x) => !teams[x]).length : 0;
      $("#roMsg").textContent = tx`✔ ${n} mahasiswa dalam ${nT} kelompok disimpan untuk ${c}.` + (miss ? tx` ⚠ ${miss} mahasiswa di daftar peserta belum punya kelompok.` : "");
    } catch (err) { $("#roMsg").textContent = "✖ " + (err.code || err.message); }
  };
  $("#roTeamDel").onclick = async () => {
    const c = $("#roCourse").value.trim(); if (!teamsOf(c) || !confirm(tx`Hapus daftar kelompok ${c}? Daftar peserta tetap ada.`)) return;
    await db.set(`roster/${courseKey(c)}/teams`, null); $("#roMsg").textContent = tx("Daftar kelompok dihapus.");
  };
  $("#roDel").onclick = async () => {
    const c = $("#roCourse").value.trim(); if (!rosterOf(c) || !confirm(tx`Hapus daftar peserta ${c}?`)) return;
    await db.set(`roster/${courseKey(c)}`, null); $("#roMsg").textContent = tx("Daftar dihapus.");
  };

  $("#rkMatrix").onchange = (e) => {
    const c = e.target.closest(".rksel"); if (!c) return;
    c.checked ? sel.add(c.dataset.k) : sel.delete(c.dataset.k); syncSel();
  };
  let delArmed = false;
  const syncSel = () => {
    delArmed = false; $("#rkDel").textContent = tx("Hapus mahasiswa terpilih");
    $("#rkMergeBar").classList.toggle("hidden", !sel.size);
    $("#rkSelInfo").textContent = tx`${sel.size} baris dipilih.`;
    $("#rkMerge").disabled = sel.size < 2;
  };
  // Hapus mahasiswa: buang nilainya dari semua kuis mata kuliah ini dan dari daftar peserta (+kelompok). Dua klik.
  $("#rkDel").onclick = async () => {
    const c = $("#rkCourse").value, xs = selected(); if (!xs.length) return;
    const ro = rosterOf(c) || {}, nRef = xs.reduce((a, x) => a + x.refs.length, 0), nRo = xs.filter((x) => x.nim && ro[x.nim]).length;
    if (!delArmed) {
      delArmed = true; $("#rkDel").textContent = tx("Ya, hapus");
      $("#rkSelInfo").textContent = tx`Hapus ${xs.length} mahasiswa (${xs.map((x) => x.name).join(", ")}): ${nRef} nilai kuis` + (nRo ? tx` dan ${nRo} dari daftar peserta` : "") + tx(". Tidak bisa dibatalkan. Klik Ya, hapus untuk melanjutkan.");
      return;
    }
    const upd = {}, roUpd = {}, k = courseKey(c);
    for (const x of xs) {
      for (const [sid, key] of x.refs) upd[`${sid}/rows/${key}`] = null;
      if (x.nim && ro[x.nim]) { roUpd[`rows/${x.nim}`] = null; roUpd[`teams/${x.nim}`] = null; }
    }
    // kuis yang tidak tersisa pesertanya dihapus utuh (rules mewajibkan rows)
    for (const sid of new Set(xs.flatMap((x) => x.refs.map(([s]) => s)))) {
      const left = Object.entries((data[sid] && data[sid].rows) || {}).filter(([key, r]) => r && !(`${sid}/rows/${key}` in upd));
      if (!left.length) { for (const p of Object.keys(upd)) if (p.startsWith(sid + "/")) delete upd[p]; upd[sid] = null; }
    }
    sel.clear(); syncSel();
    try {
      if (Object.keys(upd).length) await db.update("rekap", upd);
      if (Object.keys(roUpd).length) {
        if (Object.keys(ro).length === nRo) await db.set(`roster/${k}`, null); else await db.update(`roster/${k}`, roUpd);
      }
      $("#rkInfo").textContent = tx`${xs.length} mahasiswa dihapus dari rekap ${c}.`;
    } catch (e) { $("#rkInfo").textContent = tx("Gagal menghapus: ") + (e.code || e.message); }
  };
  // termasuk baris "belum pernah ikut" dari daftar peserta, agar baris NIM salah ketik bisa digabung ke NIM resmi
  const selected = () => { const c = $("#rkCourse").value; return withRoster(matchStudents(sessionsOf(c)), rosterOf(c)).filter((x) => sel.has(x.key)); };
  $("#rkMerge").onclick = async () => {
    const xs = selected(); if (xs.length < 2) return ($("#rkInfo").textContent = tx("Pilih minimal dua baris untuk digabung."));
    // target: baris yang NIM-nya ada di daftar peserta, lalu baris ber-NIM yang paling sering ikut (seri: yang terbaru); baris lain dialihkan ke kunci target
    const ro = rosterOf($("#rkCourse").value) || {};
    const target = xs.slice().sort((a, b) => (!ro[a.nim] - !ro[b.nim]) || (!a.nim - !b.nim) || b.attended - a.attended || (b.lastDate > a.lastDate) - (b.lastDate < a.lastDate))[0];
    const upd = {};
    for (const x of xs) if (x !== target) for (const [sid, k] of x.refs) upd[`${sid}/rows/${k}/key`] = target.key;
    sel.clear(); syncSel(); // kosongkan dulu: update memicu render ulang
    await db.update("rekap", upd);
    $("#rkInfo").textContent = tx`Digabung ke ${target.name}${target.nim ? " / " + target.nim : ""}.`;
  };
  $("#rkSplit").onclick = async () => {
    const upd = {};
    for (const x of selected()) for (const [sid, k, hasKey] of x.refs) if (hasKey) upd[`${sid}/rows/${k}/key`] = null;
    sel.clear(); syncSel();
    if (Object.keys(upd).length) await db.update("rekap", upd); else render();
  };
  $("#rkMatrix").onclick = (e) => {
    const h = e.target.closest("[data-sort]"); if (!h) return;
    const k = h.dataset.sort;
    if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === "name" || k === "nim" ? 1 : -1; } // nilai: tertinggi dulu
    render();
  };
  $("#rkCourse").onchange = () => { sel.clear(); syncSel(); localStorage.setItem("kuislive_course", $("#rkCourse").value); render(); };
  $("#rkSessions").onclick = async (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const r = data[b.dataset.del]; if (!r) return;
    if (!confirm(tx`Hapus rekap "${r.title}" (${fmtDate(r.date)}) dari ${r.course}? Data ini tidak bisa dikembalikan.`)) return;
    await db.set(`rekap/${b.dataset.del}`, null);
  };
  $("#rkDelAll").onclick = async () => {
    const c = $("#rkCourse").value, ss = sessionsOf(c); if (!ss.length) return;
    const typed = prompt(tx`Hapus SEMUA ${ss.length} rekap kuis mata kuliah "${c}"? Data tidak bisa dikembalikan. Unduh rekap (CSV) dulu bila perlu.\n\nKetik HAPUS untuk melanjutkan.`);
    if ((typed || "").trim().toUpperCase() !== (isEN ? "DELETE" : "HAPUS")) return;
    await db.update("rekap", Object.fromEntries(ss.map((s) => [s.id, null])));
  };
  // Tabel rekap satu mata kuliah (dipakai CSV dan unduhan semua kelas). Angka mentah; CSV memakai koma desimal.
  function tableOf(c) {
    const ss = sessionsOf(c), st = sortStudents(withRoster(matchStudents(ss), rosterOf(c)), ss), r1 = (v) => Math.round(v * 10) / 10;
    const head = ["No", tx("Nama"), tx("NIM"), ...ss.map((s, i) => `K${i + 1} ${s.date} ${s.title}`), tx("Ikut"), tx("Rata-rata (yang diikuti)"), tx("Rata-rata (absen = 0)"), tx("Total benar"), tx("Total soal diikuti"), tx("Variasi nama tertulis")];
    const rows = st.map((x, i) => [i + 1, x.name, x.nim, ...ss.map((s) => x.cells[s.id] ? x.cells[s.id].nilai : ""), `${x.attended}/${ss.length}`,
      r1(x.avgAttended), r1(x.avgAll), Math.round(x.correct * 100) / 100, x.nQ, [...x.names].join(" | ")]);
    return [head, ...rows];
  }
  const dl = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); };
  // Semua mata kuliah dalam satu file Excel, satu sheet per mata kuliah
  $("#rkAll").onclick = async () => {
    const cs = courses(); if (!cs.length) return;
    $("#rkAll").disabled = true;
    try {
      const used = new Set(), sheets = cs.map((c) => {
        let n = c.replace(/[\[\]:*?\/\\]/g, " ").trim().slice(0, 31) || tx("Mata kuliah"), b = n, i = 2;
        while (used.has(n.toLowerCase())) n = b.slice(0, 28) + " " + i++;
        used.add(n.toLowerCase()); return { name: n, rows: tableOf(c) };
      });
      dl(await buildXlsx(sheets), `${isEN ? "gradebook-all-classes" : "rekap-semua-kelas"}-${today()}.xlsx`);
      $("#rkInfo").textContent = tx`Diunduh: ${cs.length} mata kuliah dalam satu file Excel (satu sheet per mata kuliah).`;
    } catch (e) { $("#rkInfo").textContent = tx("Gagal membuat file: ") + e.message; }
    finally { $("#rkAll").disabled = false; }
  };
  $("#rkCsv").onclick = () => {
    const c = $("#rkCourse").value; if (!sessionsOf(c).length) return;
    const csv = tableOf(c).map((r) => r.map((v) => `"${String(typeof v === "number" ? String(v).replace(".", ",") : v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    dl(new Blob(["\uFEFF" + csv], { type: "text/csv" }), `${isEN ? "gradebook" : "rekap"}-${c.replace(/[^\w-]+/g, "_")}-${today()}.csv`);
  };
  $("#rkImpDate").value = today();
  $("#rkImport").onchange = async (e) => {
    const course = $("#rkImpCourse").value.trim(), date = $("#rkImpDate").value;
    const out = [];
    if (!course || !date) { $("#rkMsg").textContent = tx("Isi nama mata kuliah dan tanggal dulu, lalu pilih file."); e.target.value = ""; return; }
    for (const f of e.target.files) {
      try {
        const { nQ, rows } = parseHasilCsv(await f.text());
        const title = f.name.replace(/\.[^.]+$/, "").replace(/^(hasil|results)-/, "").replace(/-\d{6}( \(\d+\))?$/, "").replace(/_+/g, " ").trim();
        await db.set(`rekap/${newId()}`, { course, title, date, nQ, saved: TS, rows });
        out.push(tx`✔ ${f.name}: ${rows.length} mahasiswa`);
      } catch (err) { out.push(`✖ ${f.name}: ${err.message}`); }
    }
    e.target.value = ""; localStorage.setItem("kuislive_course", course);
    $("#rkMsg").textContent = out.join("\n"); render();
  };

  return {
    // dipanggil saat status login dosen berubah
    setAllowed(ok) {
      if (unsub) { unsub(); unsub = null; }
      data = {};
      $("#rekapPanel").classList.toggle("hidden", !ok);
      if (unsubRo) { unsubRo(); unsubRo = null; } roster = {}; roReady = false;
      if (ok) unsub = db.on("rekap", (v) => { data = v || {}; render(); });
      if (ok) unsubRo = db.on("roster", (v) => { roster = v || {}; roReady = true; syncRo(); render(); if (onChange) onChange(); });
    },
    courses,
    roster: (c) => rosterOf(c),
    rosterReady: () => roReady, // false = daftar belum termuat (bukan berarti kosong)
    teams: (c) => teamsOf(c),
    prefillSave(course, id) {
      savedId = id || null;
      $("#saveCourse").value = course || lastCourse(); $("#saveDate").value = today();
      $("#btnSaveRekap").textContent = savedId ? tx("Simpan perubahan") : tx("Simpan");
      $("#saveMsg").textContent = savedId ? tx("Sudah tersimpan di rekap.") : "";
    },
    // rows: [{name, score, correct, nilai, team}]. Sesi yang sama menimpa entri rekap yang sama (tidak dobel).
    async save(title, nQ, rows, auto = false) {
      const course = $("#saveCourse").value.trim(), date = $("#saveDate").value;
      if (!course) return ($("#saveMsg").textContent = tx("Isi nama mata kuliah.")), null;
      if (!date) return ($("#saveMsg").textContent = tx("Isi tanggal.")), null;
      try {
        const id = savedId || newId();
        await db.update(`rekap/${id}`, { course, title, date, nQ, saved: TS, rows: rows.map((r) => ({ ...r, nim: nimOf(r.name) })) });
        savedId = id;
        localStorage.setItem("kuislive_course", course);
        $("#btnSaveRekap").textContent = tx("Simpan perubahan");
        $("#saveMsg").textContent = auto ? tx`Tersimpan otomatis di rekap ${course}. Ubah mata kuliah/tanggal lalu klik Simpan perubahan bila perlu.` : tx`Tersimpan di rekap ${course}.`;
        return id;
      } catch (err) { $("#saveMsg").textContent = tx("Gagal menyimpan: ") + (err.code || err.message); return null; }
    },
  };
}
