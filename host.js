import { connect, mode, TS } from "./db.js?v=10";
import { $, esc, show, SHAPES, LETTERS, points, parseQuestions, qualityWarnings, guessSim, guessTable, TEMPLATE, PROMPT, pickQuestions, kindsOf, kindsText, qKey as qHash, isMulti, keysOf, answerFrac, answerLabel, keyLabel, fmtNum, csvNum } from "./common.js?v=24";
import { tx, dec, tfLetter, tfWord, isEN, LOCALE, LANGQ } from "./i18n.js?v=6";
import { initRekap, nimOf } from "./rekap.js?v=29";
import { initTasks } from "./tasks.js?v=19";

const db = await connect({ owner: true });
const rekap = initRekap(db, TS, () => { renderBank(); tasks.syncRoster(); });
let bank = {}; // diisi oleh langganan bank soal di bawah
const tasks = initTasks(db, TS, { bank: () => bank, demo: mode === "demo", roster: (c) => rekap.roster(c), rosterReady: () => rekap.rosterReady() });
if (mode === "demo") { $("#demoBanner").classList.remove("hidden"); window.kuisDemoDb = db; } // pengait uji (hanya mode demo)

let Q = [], limitMs = 15000, showText = false, pin = "", title = "", idx = -1;
let useFileTime = false; // kolom waktu di file soal dipakai hanya bila dosen mencentang "Pakai kolom waktu dari file soal"
// B/S + alasan berjalan dua langkah (BENAR/SALAH, lalu alasan); qLimit berlaku untuk tiap langkah
const qLimit = (q) => (useFileTime && q && q.time ? q.time * 1000 : limitMs);
let players = {};            // uid -> {name}
const res = {};              // uid -> {name, score, correct, timeMs, perQ: []}
let unsubAns = null, unsubTf = null, tick = null, ending = false, curStart = 0, curStep = 0; // curStep: ms dari awal soal sampai alasan tampil (B/S + alasan)
let unsubPlayers = null, csvDone = false, closed = false, rekapId = null; // rekapId: rekap yang tersimpan otomatis untuk sesi ini
let nTeams = 0, teamScoreMode = "avg", vehicle = "horse";
const T = {};                // nomor kelompok -> {score, correct, perQ: [], members}
const VEH = { horse: "🏇", car: "🏎️" };
const G = () => `games/${pin}`;

/* ---------- Bank soal & editor ---------- */
let editingId = null, unsubBank = null;
const B = () => "bank"; // satu bank bersama untuk akun dosen yang diizinkan
let allowed = false, denied = false; // denied: akun Google yang baru dicoba tidak diizinkan
const msg = (t) => ($("#setupMsg").textContent = t);

function openEditor(id) {
  editingId = id || null;
  const q = id ? bank[id] : null;
  $("#editorTitle").textContent = q ? tx("Edit kuis") : tx("Kuis baru");
  $("#title").value = q ? q.title : "";
  $("#qCourse").value = q ? (q.course || "") : (bankCourse !== ALL && bankCourse !== NONE ? bankCourse : "");
  $("#paste").value = q ? q.csv : "";
  msg("");
  $("#editor").classList.remove("hidden");
  $("#editor").scrollIntoView({ behavior: "smooth" });
}

async function renderAuth() {
  const u = db.user();
  allowed = false;
  if (u.google) denied = false;
  if (unsubBank) { unsubBank(); unsubBank = null; }
  bank = {};
  if (u.google) {
    try { await db.get(B()); allowed = true; }
    catch {
      const email = u.email; denied = true;
      await db.signOut();
      $("#authInfo").textContent = tx`Akun ${email} tidak diizinkan memakai layar dosen.`;
    }
  }
  if (allowed) $("#authInfo").textContent = tx`Masuk sebagai ${u.email}`;
  else if (!u.google && !denied) $("#authInfo").textContent = "";
  $("#btnLogin").classList.toggle("hidden", allowed);
  $("#btnLogout").classList.toggle("hidden", !allowed);
  document.querySelectorAll("#btnNew, #importFiles").forEach((el) => (el.closest("label") || el).classList.toggle("hidden", !allowed));
  if (!allowed) $("#editor").classList.add("hidden");
  if (allowed) unsubBank = db.on(B(), (v) => { bank = v || {}; renderBank(); });
  else renderBank();
  rekap.setAllowed(allowed); tasks.setAllowed(allowed);
  $("#homeTabs").classList.toggle("hidden", !allowed);
  setTab(allowed ? localStorage.getItem("kuislive_tab") || "bank" : "");
  if (allowed) cleanOldSessions();
  $("#backupRow").classList.toggle("hidden", !allowed);
}

const biasCache = {};
function biasOf(csv) {
  if (!(csv in biasCache)) { try { biasCache[csv] = qualityWarnings(parseQuestions(csv)).join("\n"); } catch { biasCache[csv] = ""; } }
  return biasCache[csv];
}

/* Tab beranda dosen: Bank soal & kuis live · Tugas mandiri · Rekap */
function setTab(t) {
  if (t) $("#s-setup").dataset.cur = t; else delete $("#s-setup").dataset.cur;
  document.querySelectorAll("#homeTabs button").forEach((b) => b.classList.toggle("sel", b.dataset.tab === t));
  if (t) localStorage.setItem("kuislive_tab", t);
}
$("#homeTabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab); };
window.kuisSetTab = setTab;

/* Riwayat mutu butir per soal: bank/{id}/stats/{kunci teks} = {p, D, n, at, flag}. Kunci memakai teks + opsi terurut agar tahan acak opsi. */
const statKey = (q) => qHash({ text: q.text, options: [...q.options].sort() });
function flaggedOf(id) {
  const b = bank[id]; if (!b || !b.stats) return [];
  let qs; try { qs = parseQuestions(b.csv); } catch { return []; }
  return qs.map((q, i) => ({ i, q, s: b.stats[statKey(q)] })).filter((x) => x.s && x.s.flag);
}

/* Kategori bank soal per mata kuliah */
const ALL = "\u0000semua", NONE = "\u0000tanpa";
let bankCourse = localStorage.getItem("kuislive_bankcourse") || ALL;
function renderCourseTabs(all) {
  const cnt = {};
  for (const [, q] of all) { const c = q.course || NONE; cnt[c] = (cnt[c] || 0) + 1; }
  const names = Object.keys(cnt).filter((c) => c !== NONE).sort((a, b) => a.localeCompare(b, "id"));
  if (bankCourse !== ALL && !cnt[bankCourse]) bankCourse = ALL;
  const tab = (key, label, n) => `<button class="${bankCourse === key ? "sel" : ""}" data-c="${esc(key)}">${esc(label)} <span>${n}</span></button>`;
  $("#courseTabs").innerHTML = !all.length ? "" : tab(ALL, tx("Semua"), all.length) + names.map((c) => tab(c, c, cnt[c])).join("") + (cnt[NONE] ? tab(NONE, tx("Tanpa mata kuliah"), cnt[NONE]) : "");
  const known = new Set([...names, ...rekap.courses()]);
  $("#bankCourseList").innerHTML = [...known].map((c) => `<option value="${esc(c)}">`).join("");
}
$("#courseTabs").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  bankCourse = b.dataset.c; localStorage.setItem("kuislive_bankcourse", bankCourse); renderBank();
};

function renderBank() {
  const all = Object.entries(bank).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
  renderCourseTabs(all);
  const items = bankCourse === ALL ? all : all.filter(([, q]) => (q.course || NONE) === bankCourse);
  $("#thCourse").classList.toggle("hidden", bankCourse !== ALL);
  $("#bankHint").textContent = !allowed
    ? tx("Layar dosen hanya untuk akun yang diizinkan. Silakan masuk dengan Google.")
    : items.length ? "" : tx("Bank soal masih kosong. Klik + Kuis baru atau Impor file CSV.");
  $("#bankTable").classList.toggle("hidden", !items.length);
  $("#bankBody").innerHTML = items.map(([id, q]) => tx`<tr>
    <td><b>${esc(q.title)}</b>${biasOf(q.csv) ? tx` <span class="warnchip" title="${esc(biasOf(q.csv))}">⚠ pola kunci</span>` : ""}${(() => { const f = flaggedOf(id); return f.length ? tx` <span class="warnchip" title="${esc(f.map((x) => tx`Soal ${x.i + 1}: ${tx(x.s.flag)} (p ${x.s.p}, D ${x.s.D}, ${x.s.n} peserta) · ${x.q.text.slice(0, 60)}`).join("\n"))}">⚠ ${f.length} soal perlu ditinjau</span>` : ""; })()}</td>${bankCourse === ALL ? `<td class="muted">${esc(q.course || "-")}</td>` : ""}<td>${q.n || "?"}</td>
    <td class="muted">${q.updated ? new Date(q.updated).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : ""}</td>
    <td style="text-align:right;white-space:nowrap">
      <button class="btn" data-act="play" data-id="${id}">Mainkan</button>
      <button class="btn ghost" data-act="task" data-id="${id}" title="Dikerjakan mandiri lewat link sampai deadline">Jadikan tugas</button>
      <button class="btn ghost" data-act="edit" data-id="${id}">Edit</button>
      <button class="btn ghost" data-act="del" data-id="${id}">Hapus</button>
    </td></tr>`).join("");
}

$("#bankBody").onclick = async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const id = b.dataset.id, q = bank[id]; if (!q) return;
  if (b.dataset.act === "edit") openEditor(id);
  if (b.dataset.act === "task") tasks.openForm(id);
  if (b.dataset.act === "del" && confirm(tx`Hapus kuis "${q.title}" dari bank soal?`)) await db.set(`${B()}/${id}`, null);
  if (b.dataset.act === "play") {
    try { await startSession(parseQuestions(q.csv), q.title, q.course || "", id); }
    catch (err) { alert(tx("Soal tidak valid: ") + err.message); }
  }
};

$("#btnLogin").onclick = async () => {
  $("#authInfo").textContent = "";
  try { await db.signInGoogle(); await renderAuth(); }
  catch (err) { $("#authInfo").textContent = tx("Gagal masuk: ") + (err.code || err.message); }
};
$("#btnLogout").onclick = async () => { await db.signOut(); renderAuth(); };
$("#btnNew").onclick = () => openEditor(null);
function download(text, name, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type }));
  a.download = name; a.click();
}
document.querySelectorAll(".btnTemplate").forEach((b) => (b.onclick = (e) => { e.preventDefault(); download(TEMPLATE, isEN ? "kuis-live-question-template.csv" : "template-soal-kuis-live.csv", "text/csv"); }));
document.querySelectorAll(".btnPrompt").forEach((b) => (b.onclick = (e) => { e.preventDefault(); download(PROMPT, isEN ? "kuis-live-question-prompt.md" : "prompt-buat-soal-kuis-live.md", "text/markdown"); }));
$("#btnGuess").onclick = () => {
  try { const qs = parseQuestions($("#paste").value); msg(guessTable(guessSim(qs)) || tx("Uji tebakan hanya untuk pilihan ganda satu jawaban dan alasan B/S (minimal 3 opsi).")); }
  catch (err) { msg(err.message); }
};
$("#btnCancel").onclick = () => { $("#editor").classList.add("hidden"); editingId = null; };
$("#file").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $("#paste").value = await f.text();
  if (!$("#title").value.trim()) $("#title").value = titleFromFile(f.name);
  e.target.value = "";
};

const titleFromFile = (n) => n.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function saveQuiz(id, title, csv, course) {
  const limit = Number($("#limit").value);
  const qs = parseQuestions(csv); // validasi dulu
  const used = bank[id] && bank[id].used; // riwayat rotasi dipertahankan; soal yang diubah otomatis dianggap baru
  const stats = bank[id] && bank[id].stats; // riwayat mutu butir: soal yang teksnya diubah tidak lagi cocok (otomatis dianggap baru)
  await db.set(`${B()}/${id}`, { title, limit, csv, n: qs.length, updated: TS, ...(course ? { course } : {}), ...(used ? { used } : {}), ...(stats ? { stats } : {}) });
  return { n: `${qs.length} (${kindsText(qs)})`, warn: qualityWarnings(qs).join("\n") };
}

$("#btnSave").onclick = async () => {
  const t = $("#title").value.trim();
  if (!t) return msg(tx("Isi judul kuis."));
  try {
    const id = editingId || newId();
    const { n, warn } = await saveQuiz(id, t, $("#paste").value, $("#qCourse").value.trim());
    editingId = id; $("#editorTitle").textContent = tx("Edit kuis"); msg(tx`Tersimpan: ${n} soal.` + (warn ? "\n" + warn : ""));
  } catch (err) { msg(err.message); }
};

$("#importFiles").onchange = async (e) => {
  if (!allowed) { e.target.value = ""; return; }
  const out = [];
  for (const f of e.target.files) {
    try { const { n, warn } = await saveQuiz(newId(), titleFromFile(f.name), await f.text(), bankCourse !== ALL && bankCourse !== NONE ? bankCourse : ""); out.push(tx`✔ ${f.name}: ${n} soal` + (warn ? "\n   " + warn : "")); }
    catch (err) { out.push(`✖ ${f.name}: ${err.message}`); }
  }
  e.target.value = "";
  alert(tx("Hasil impor:\n") + out.join("\n"));
};

$("#btnCreate").onclick = async () => {
  let qs;
  try { qs = parseQuestions($("#paste").value); } catch (err) { return msg(err.message); }
  await startSession(qs, $("#title").value.trim() || tx("Kuis"), $("#qCourse").value.trim());
};

let curCourse = "", requireNim = true, curBankId = null;
// Kelompok tetap dari daftar mata kuliah: teamList = {nim: nomor}; null = mahasiswa memilih sendiri
let teamList = null;
const teamOf = (p) => (teamList ? teamList[nimOf(p.name)] || 0 : (p && p.team) || 0);
const listSize = (k) => (teamList ? Object.values(teamList).filter((x) => x === k).length : 0);
// Acak urutan soal dan/atau urutan opsi pilihan ganda (sama untuk semua peserta karena opsi tampil di proyektor).
const shuffled = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function shuffleQuiz(qs, byQ, byOpt) {
  let out = byQ ? shuffled(qs) : qs.slice();
  if (byOpt) out = out.map((q) => {
    if (q.tf) return q;
    const order = shuffled(q.options.map((_, i) => i));
    return { ...q, options: order.map((i) => q.options[i]), correct: isMulti(q) ? q.correct.map((k) => order.indexOf(k)).sort() : order.indexOf(q.correct) };
  });
  return out;
}
let pickInfo = "", pendingUsed = null; // riwayat rotasi baru disimpan saat kuis dimulai (Batal di lobi tidak menghabiskan soal)
async function startSession(qs, t, course, bankId) {
  title = t; curCourse = course || ""; curBankId = bankId || null;
  // Jumlah soal tampil: n soal acak; rotasi (utamakan yang belum keluar) hanya untuk kuis dari bank soal
  const n = Math.floor(Number($("#nPick").value) || 0), rotate = $("#rotate").checked && !!bankId;
  const bq = bankId && bank[bankId];
  const pk = pickQuestions(qs, n, (bq && bq.used) || {}, rotate);
  Q = pk.picked;
  pickInfo = Q.length < qs.length ? tx`${Q.length} dari ${qs.length} soal` + (rotate ? tx`, ${Math.min(pk.fresh, Q.length)} belum pernah keluar` : "") : "";
  pendingUsed = rotate && Q.length < qs.length ? { id: bankId, used: pk.used } : null;
  limitMs = Number($("#limit").value) * 1000; useFileTime = $("#fileTime").checked; showText = $("#showOnPhone").checked;
  teamList = null;
  if ($("#teams").value === "list") {
    teamList = curCourse ? rekap.teams(curCourse) : null;
    if (!teamList) return msg(curCourse ? tx`Belum ada daftar kelompok untuk mata kuliah "${curCourse}". Impor di Rekap nilai > Daftar peserta mata kuliah, atau pilih jumlah kelompok biasa.` : tx("Mode sesuai daftar butuh mata kuliah: isi mata kuliah pada kuis di bank soal."));
    if (!requireNimChecked()) return msg(tx("Mode kelompok sesuai daftar butuh NIM: nyalakan Wajib isi NIM."));
  }
  nTeams = teamList ? Math.max(...Object.values(teamList)) : Number($("#teams").value); teamScoreMode = $("#teamScore").value; vehicle = $("#vehicle").value;
  requireNim = $("#requireNim").checked; autoSec = Number($("#auto").value) || 0; autoPaused = false;
  Q = shuffleQuiz(Q, $("#shuffleQ").checked, $("#shuffleOpt").checked);
  msg(tx("Membuat sesi..."));
  try {
    for (let i = 0; i < 20; i++) {
      pin = String(Math.floor(100000 + Math.random() * 900000));
      if (!(await db.get(`${G()}/host`))) break;
    }
    await db.set(`${G()}/host`, db.uid());
    await db.update(G(), { title, created: TS, state: { phase: "lobby", total: Q.length, kinds: kindsOf(Q), ...(nTeams ? { teams: nTeams, teamScore: teamScoreMode, ...(teamList ? { teamList: true } : {}) } : {}), ...(requireNim ? {} : { nim: false }) } });
  } catch (err) { msg(tx("Gagal membuat sesi: ") + err.message); return; }
  openLobby();
}

// Pengaturan sesi diingat di browser ini
try {
  const ps = JSON.parse(localStorage.getItem("kuislive_settings") || "{}");
  if (ps.limit) $("#limit").value = String(ps.limit);
  if (typeof ps.show === "boolean") $("#showOnPhone").checked = ps.show;
  if (ps.teams != null) $("#teams").value = String(ps.teams);
  if (ps.teamScore) $("#teamScore").value = ps.teamScore;
  if (ps.vehicle) $("#vehicle").value = ps.vehicle;
  for (const k of ["shuffleQ", "shuffleOpt", "rotate", "fileTime"]) if (typeof ps[k] === "boolean") $("#" + k).checked = ps[k];
  if (ps.nPick) $("#nPick").value = String(ps.nPick);
  if (ps.auto != null) $("#auto").value = String(ps.auto);
} catch {}
const syncTeamBox = () => $("#teamScoreBox").classList.toggle("hidden", $("#teams").value === "0");
syncTeamBox();
const requireNimChecked = () => $("#requireNim").checked;
const sentTeam = {}, sentWarn = {};
const saveSettings = () => {
  syncTeamBox();
  localStorage.setItem("kuislive_settings", JSON.stringify({ limit: Number($("#limit").value), show: $("#showOnPhone").checked,
    teams: $("#teams").value, teamScore: $("#teamScore").value, vehicle: $("#vehicle").value,
    shuffleQ: $("#shuffleQ").checked, shuffleOpt: $("#shuffleOpt").checked, fileTime: $("#fileTime").checked,
    nPick: Number($("#nPick").value) || 0, rotate: $("#rotate").checked, auto: Number($("#auto").value) || 0 }));
};
["#limit", "#showOnPhone", "#teams", "#teamScore", "#vehicle", "#shuffleQ", "#shuffleOpt", "#fileTime", "#requireNim", "#nPick", "#rotate", "#auto"].forEach((id) => ($(id).onchange = saveSettings));

renderAuth().then(checkResume);

function joinUrl() {
  const base = location.href.replace(/host\.html.*$/, "").split("?")[0];
  return `${base}index.html?pin=${pin}${mode === "demo" ? "&demo=1" : ""}${LANGQ}`;
}

let sessDesc = "";
function openLobby() {
  if (!sessDesc) sessDesc = tx`${title} (${pickInfo || Q.length + tx(" soal")}, ${useFileTime && Q.some((q) => q.time) ? tx`${limitMs / 1000} detik/soal (sebagian soal memakai waktu dari file)` : tx`${limitMs / 1000} detik/soal`}, soal ${showText ? tx("tampil") : tx("tidak tampil")} di HP` +
    (nTeams ? tx`, ${nTeams} kelompok, nilai ${teamScoreMode === "all" ? tx("hanya bila semua benar") : tx("rata-rata anggota")}` : tx(", individu")) +
    ($("#shuffleQ").checked ? tx(", soal diacak") : "") + ($("#shuffleOpt").checked ? tx(", opsi diacak") : "") + (requireNim ? "" : tx(", tanpa NIM")) + (autoSec ? tx`, lanjut otomatis ${autoSec} detik` : "") + ")";
  $("#lobbyTitle").textContent = sessDesc;
  $("#pin").textContent = pin;
  const url = joinUrl();
  $("#joinUrl").textContent = url.replace(/^https?:\/\//, "");
  try { const qr = qrcode(0, "M"); qr.addData(url); qr.make(); $("#qr").innerHTML = qr.createSvgTag({ scalable: true, margin: 2 }); } catch { $("#qr").textContent = ""; }
  subscribePlayers();
  saveSnap();
  show("s-lobby");
}
// ⚠ bila mata kuliah sesi punya daftar peserta dan NIM tidak ada di daftar
const offRoster = (p) => { const ro = curCourse && rekap.roster(curCourse), n = nimOf(p.name); return !!(ro && n && !ro[n]); };
const chip = (p, u) => `<span class="chip${offRoster(p) ? " warn" : ""}" ${offRoster(p) ? tx('title="NIM tidak ada di daftar peserta mata kuliah"') : ""}>${offRoster(p) ? "⚠ " : ""}${esc(p.name)}${idx < 0 ? tx` <button class="kick" data-u="${u}" title="Keluarkan dari sesi">✕</button>` : ""}</span>`;
$("#chips").onclick = async (e) => {
  const b = e.target.closest(".kick"); if (!b || idx >= 0) return;
  const u = b.dataset.u, p = players[u]; if (!p) return;
  const nim = nimOf(p.name), upd = { [`players/${u}`]: null };
  if (nim) upd[`nims/${nim}`] = null;
  await db.update(G(), upd);
};
function subscribePlayers() {
  if (unsubPlayers) unsubPlayers();
  unsubPlayers = db.on(`${G()}/players`, (v) => {
    players = v || {};
    if (idx < 0) for (const u of Object.keys(res)) if (!players[u]) delete res[u]; // keluar saat lobi
    for (const [u, p] of Object.entries(players)) {
      if (!res[u]) res[u] = { name: p.name, score: 0, correct: 0, timeMs: 0, perQ: [], ...(teamList ? { team: teamOf(p) } : {}) }; // daftar kelompok: yang terlambat masuk tetap ikut kelompoknya
      if (idx < 0) { res[u].name = p.name; res[u].team = teamOf(p); } // ubah data saat lobi
    }
    const list = Object.entries(players).sort((a, b) => a[1].name.localeCompare(b[1].name));
    $("#nPlayers").textContent = list.length;
    if (nTeams) {
      const groups = Array.from({ length: nTeams }, (_, i) => list.filter(([, p]) => teamOf(p) === i + 1));
      const none = teamList ? list.filter(([, p]) => !teamOf(p)) : [];
      $("#chips").innerHTML = groups.map((g, i) => tx`<div class="teamgrp"><h4>Kelompok ${i + 1} (${g.length}${teamList ? tx`/${listSize(i + 1)} hadir` : ""})</h4>${g.map(([u, p]) => chip(p, u)).join(" ") || tx('<span class="muted">belum ada</span>')}</div>`).join("") +
        (none.length ? tx`<div class="teamgrp"><h4>⚠ Tidak ada di daftar kelompok (${none.length}, dinilai individu)</h4>${none.map(([u, p]) => chip(p, u)).join(" ")}</div>` : "");
      // nomor kelompok dikirim ke HP pemiliknya (scores/{uid} hanya terbaca pemilik dan dosen)
      if (teamList && idx < 0) for (const [u, p] of list) { const k = teamOf(p); if (k && sentTeam[u] !== k) { sentTeam[u] = k; db.set(`${G()}/scores/${u}/team`, { k }).catch(() => {}); } }
    } else $("#chips").innerHTML = list.map(([u, p]) => chip(p, u)).join("");
    // peringatan ke HP: NIM tidak ada di daftar peserta (mungkin salah ketik); mahasiswa bisa ubah data selama lobi
    if (idx < 0) for (const [u, p] of list) { const w = offRoster(p); if (!!sentWarn[u] !== w) { sentWarn[u] = w; db.set(`${G()}/scores/${u}/nimWarn`, w || null).catch(() => {}); } }
    $("#btnStart").disabled = list.length === 0;
    if (idx < 0) saveSnap();
  });
}

/* ---------- Soal ---------- */
/* ---------- Lanjut otomatis ----------
 Bila diaktifkan, layar kunci jawaban dan pacuan berganti sendiri setelah N detik (soal sudah otomatis tertutup
 saat waktu habis atau semua menjawab). Klik manual tetap bisa kapan saja; tombol Jeda menahan hitung mundur. */
let autoSec = 0, autoT = null, autoLeft = 0, autoBtn = null, autoLabel = "", autoPaused = false;
function autoStop() {
  clearInterval(autoT); autoT = null;
  if (autoBtn) autoBtn.textContent = autoLabel;
  autoBtn = null;
  document.querySelectorAll(".autoPause").forEach((b) => b.classList.add("hidden"));
}
function autoSchedule(btn) {
  autoStop(); if (!autoSec) return;
  autoBtn = btn; autoLabel = btn.textContent; autoLeft = autoSec;
  document.querySelectorAll(".autoPause").forEach((b) => { b.classList.remove("hidden"); b.textContent = autoPaused ? tx("Lanjutkan otomatis") : tx("Jeda otomatis"); });
  const paint = () => { btn.textContent = autoPaused ? tx`${autoLabel} (dijeda)` : `${autoLabel} (${autoLeft})`; };
  paint();
  autoT = setInterval(() => {
    if (autoPaused) return paint();
    autoLeft--; paint();
    if (autoLeft <= 0) { const b = btn; autoStop(); b.click(); }
  }, 1000);
}
document.querySelectorAll(".autoPause").forEach((b) => (b.onclick = () => {
  autoPaused = !autoPaused;
  document.querySelectorAll(".autoPause").forEach((x) => (x.textContent = autoPaused ? tx("Lanjutkan otomatis") : tx("Jeda otomatis")));
}));

$("#btnStart").onclick = () => {
  if (pendingUsed) { const p = pendingUsed; pendingUsed = null; db.set(`${B()}/${p.id}/used`, p.used).catch(() => {}); }
  nextQuestion();
};
$("#btnNext").onclick = () => { autoStop(); nextQuestion(); };

function showQuestion() {
  const q = Q[idx];
  $("#qNum").textContent = tx`Soal ${idx + 1} dari ${Q.length}`;
  $("#qText").textContent = q.text;
  $("#qMulti").classList.toggle("hidden", !isMulti(q) && !q.tfr);
  const step1 = q.tfr && !curStep; // alasan belum tampil
  $("#qMulti").textContent = step1 ? tx("Langkah 1 dari 2: pilih BENAR atau SALAH di HP (langsung terkunci). Pilihan alasan muncul setelah ini.")
    : q.tfr ? tx("Langkah 2 dari 2: BENAR/SALAH sudah terkunci. Sekarang pilih alasannya (A-D) di HP. Alasan salah = jawaban gugur.")
    : tx("Jawaban bisa lebih dari satu: pilih semua yang benar. Pilihan terkunci sendiri saat waktu habis.");
  $("#btnCloseQ").textContent = step1 ? tx("Lanjut ke alasan") : tx("Tutup soal sekarang");
  // B/S + alasan: BENAR/SALAH selalu tampil di proyektor (besar di langkah 1, ringkas dan terkunci di langkah 2); teks alasan hanya di langkah 2
  $("#qOpts").innerHTML = step1 ? ["BENAR", "SALAH"].map((w, t) => `<div class="opt tb${t}">${tfWord(w)}</div>`).join("")
    : (q.tfr ? `<div class="tfrow">🔒 ${["BENAR", "SALAH"].map((w, t) => `<span class="tfchip on tb${t}">${tfWord(w)}</span>`).join("")}</div>` : "") + q.options.map((o, i) => `<div class="opt c${i}"><span class="shape">${SHAPES[i]}</span>${esc(q.tf ? tfWord(o) : o)}</div>`).join("");
  $("#nAns").textContent = "0"; $("#countdown").textContent = qLimit(q) / 1000;
  $("#timerBar").style.width = "100%";
  show("s-question");
}
async function nextQuestion() {
  idx++;
  if (idx >= Q.length) return finish();
  const q = Q[idx], qKey = "q" + idx;
  ending = false; curStart = 0; curStep = 0;
  showQuestion();
  await db.set(`${G()}/state`, {
    phase: "question", idx, qKey, total: Q.length, limitMs: qLimit(q) * (q.tfr ? 2 : 1), nOpt: q.options.length,
    labels: q.tf ? ["BENAR", "SALAH"] : LETTERS.slice(0, q.options.length), startAt: TS, ...(isMulti(q) ? { multi: true } : {}), ...(q.tfr ? { tfr: true, tfLock: true, step: 1, tfMs: qLimit(q) } : {}),
    ...(showText ? { text: q.text, options: q.tf || q.tfr ? null : q.options } : {}),
  });
  curStart = await db.get(`${G()}/state/startAt`);
  saveSnap();
  watchQuestion(qKey);
}
// B/S + alasan, langkah 2: begitu step = 2 rules menolak perubahan tf/{qKey}/{uid} (BENAR/SALAH terkunci di server);
// alasan baru ditampilkan dan teksnya baru dikirim sekarang
async function openReasons() {
  const q = Q[idx]; if (!curStart || curStep || ending) return;
  if (unsubTf) { unsubTf(); unsubTf = null; }
  curStep = Math.max(1, Date.now() + db.serverOffset() - curStart);
  showQuestion();
  await db.update(`${G()}/state`, { step: 2, tfMs: curStep, limitMs: curStep + qLimit(q), ...(showText ? { options: q.options } : {}) });
}
function watchQuestion(qKey) {
  if (unsubAns) unsubAns();
  if (unsubTf) { unsubTf(); unsubTf = null; }
  if (Q[idx].tfr && !curStep) unsubTf = db.on(`${G()}/tf/${qKey}`, (v) => { // langkah 1: jumlah yang sudah memilih; pilihan terkunci saat diklik, jadi alasan dibuka begitu semua memilih
    if (curStep) return;
    const n = v ? Object.keys(v).length : 0; $("#nAns").textContent = n;
    if (n > 0 && n >= Object.keys(players).length) openReasons();
  });
  unsubAns = db.on(`${G()}/answers/${qKey}`, (v) => {
    const n = v ? Object.keys(v).length : 0;
    if (!Q[idx].tfr || curStep) $("#nAns").textContent = n;
    // lebih dari satu jawaban: pilihan masih bisa diubah, jadi soal baru ditutup saat waktu habis (atau oleh dosen)
    if (!isMulti(Q[idx]) && n > 0 && n >= Object.keys(players).length) endQuestion();
  });
  clearInterval(tick);
  tick = setInterval(() => {
    const serverNow = Date.now() + db.serverOffset();
    const lim = qLimit(Q[idx]), left = Math.max(0, curStart + curStep + lim - serverNow);
    $("#countdown").textContent = Math.ceil(left / 1000);
    $("#timerBar").style.width = (left / lim * 100) + "%";
    if (left <= 0) Q[idx].tfr && !curStep ? openReasons() : endQuestion();
  }, 100);
}

async function endQuestion() {
  if (ending) return; ending = true;
  clearInterval(tick);
  await new Promise((r) => setTimeout(r, 700)); // beri waktu jawaban terakhir tiba
  if (unsubAns) { unsubAns(); unsubAns = null; }
  const q = Q[idx], qKey = "q" + idx;
  const ans = (await db.get(`${G()}/answers/${qKey}`)) || {};
  const dist = Array(q.options.length).fill(0);
  const scoreUpd = {};
  for (const u of Object.keys(players)) {
    const r = res[u] || (res[u] = { name: players[u].name, score: 0, correct: 0, timeMs: 0, perQ: [] });
    const a = ans[u];
    let ok = false, pts = 0, answered = false;
    r.ans = r.ans || []; r.sec = r.sec || [];
    r.ans[idx] = "-"; r.sec[idx] = "";
    let frac = 0;
    if (a && Number.isInteger(a.c)) {
      const el = a.at - curStart - curStep; // B/S + alasan: dihitung sejak alasan tampil
      if (el <= qLimit(q) + (isMulti(q) ? 1000 : 500)) { // multi: perubahan terakhir yang diterima rules (+1000) tidak boleh menggugurkan pilihan sebelumnya
        answered = true;
        q.options.forEach((_, i) => { if (isMulti(q) ? a.c & (1 << i) : q.tfr ? (a.c & 3) === i : a.c === i) dist[i]++; });
        r.ans[idx] = answerLabel(q, a.c);
        r.sec[idx] = (Math.max(0, el) / 1000).toFixed(1).replace(".", ",");
        frac = answerFrac(q, a.c); ok = frac === 1;
        // lebih dari satu jawaban: poin dan jumlah benar sebanding dengan nilai sebagian
        if (frac > 0) { pts = Math.round(points(el, qLimit(q)) * frac); r.correct = Math.round((r.correct + frac) * 1000) / 1000; r.timeMs += Math.max(0, el); }
      }
    }
    r.score += pts; r.perQ[idx] = Math.round(frac * 1000) / 1000;
    const why = q.tfr && answered && !ok && Number.isInteger(a.c) && (a.c >> 2) === q.tfKey ? { why: "alasan" } : {}; // B/S tepat, alasan salah
    r._last = { ok, pts, answered, ...(frac > 0 && frac < 1 ? { part: true } : {}), ...why };
  }
  if (nTeams) scoreTeams();
  const ranked = ranking(), tr = teamRanking();
  ranked.forEach((r, i) => {
    scoreUpd[r.uid] = { name: r.name, score: r.score, correct: r.correct, rank: i + 1, of: ranked.length, last: res[r.uid]._last };
    const k = res[r.uid].team, ti = tr.findIndex((t) => t.k === k);
    if (nTeams && ti >= 0) scoreUpd[r.uid].team = { k, score: tr[ti].score, rank: ti + 1, of: tr.length, allOk: T[k]._allOk };
  });
  await db.update(G(), { scores: scoreUpd, state: { phase: "reveal", idx, qKey, total: Q.length, correct: q.correct, nOpt: q.options.length } });
  scored = idx; saveSnap();

  $("#rNum").textContent = tx`Soal ${idx + 1} dari ${Q.length}`;
  $("#rText").textContent = q.text + (q.tfr ? tx`  →  ${tfWord(q.tfKey ? "SALAH" : "BENAR")}, alasan:` : "");
  const ks = keysOf(q);
  $("#rOpts").innerHTML = q.options.map((o, i) => `<div class="opt c${i} ${ks.includes(i) ? "" : "dim"}"><span class="shape">${ks.includes(i) ? "✔" : SHAPES[i]}</span>${esc(q.tf ? tfWord(o) : o)}</div>`).join("");
  const mx = Math.max(1, ...dist);
  $("#rBar").innerHTML = dist.map((n, i) => `<div class="c${i}" style="height:${28 + n / mx * 140}px">${n}</div>`).join("");
  $("#rExpl").textContent = q.expl || "";
  show("s-reveal");
  autoSchedule($("#btnToRace"));
}

/* ---------- Kelompok ----------
 Nilai kelompok per soal: rata-rata poin anggota (anggota salah/tidak menjawab = 0, sehingga menurunkan nilai kelompok),
 atau, pada mode "all", poin hanya diberikan bila semua anggota benar. */
function scoreTeams() {
  const members = {};
  // daftar kelompok: pembagi = anggota terdaftar (yang tidak hadir dihitung 0); tanpa daftar: anggota yang masuk
  for (const u of Object.keys(players)) { const r = res[u]; if (r && r.team) (members[r.team] = members[r.team] || []).push(r); }
  for (const [k, ms] of Object.entries(members)) {
    const t = T[k] || (T[k] = { score: 0, correct: 0, perQ: [] });
    const allOk = ms.every((r) => r._last && r._last.ok);
    const avg = Math.round(ms.reduce((s, r) => s + ((r._last && r._last.pts) || 0), 0) / Math.max(ms.length, listSize(Number(k))));
    const pts = teamScoreMode === "all" && !allOk ? 0 : avg;
    t.score += pts; t.perQ[idx] = allOk ? 1 : 0; if (allOk) t.correct++;
    t.members = ms.length; t.listed = listSize(Number(k)) || undefined; t._allOk = allOk;
  }
}
function teamRanking() {
  return Object.entries(T).map(([k, t]) => ({ k: Number(k), ...t }))
    .sort((a, b) => b.score - a.score || b.correct - a.correct || a.k - b.k);
}
const memberNames = (k) => Object.values(res).filter((r) => r.team === k).map((r) => r.name);

function ranking() {
  return Object.entries(res).map(([uid, r]) => ({ uid, ...r }))
    .sort((a, b) => b.score - a.score || b.correct - a.correct || a.timeMs - b.timeMs || a.name.localeCompare(b.name));
}

/* ---------- Pacuan ---------- */
$("#btnToRace").onclick = () => {
  autoStop();
  const maxPossible = Math.max(1, (idx + 1) * 1000);
  const pos = (score) => Math.min(78, 3 + (score / maxPossible) * 75);
  const ic = VEH[vehicle] || VEH.horse, laneCls = vehicle === "car" ? "lane car" : "lane";
  let top, label, prevOf, info;
  if (nTeams) {
    const tr = teamRanking(); top = tr.slice(0, 20);
    label = (t) => tx`Kelompok ${t.k} (${t.members}${t.listed ? "/" + t.listed : ""} org) · ${t.score}`; prevOf = (t) => T[t.k];
    info = tx`Setelah soal ${idx + 1} dari ${Q.length} · ${tr.length} kelompok`;
  } else {
    const ranked = ranking(); top = ranked.slice(0, 10);
    label = (r) => `${r.name} · ${r.score}`; prevOf = (r) => res[r.uid];
    info = tx`Setelah soal ${idx + 1} dari ${Q.length} · 10 teratas dari ${ranked.length}`;
    ranked.slice(10).forEach((r) => { res[r.uid]._prev = pos(r.score); }); // posisi untuk yang di luar 10 besar
  }
  $("#raceInfo").textContent = info;
  const track = $("#track");
  track.innerHTML = top.map((r, i) => `<div class="${laneCls}"><span class="rk">${i + 1}</span><div class="horse" data-i="${i}" style="left:${prevOf(r)._prev || 0}%"><span class="h">${ic}</span><span class="lbl">${esc(label(r))}</span></div><div class="finish"></div></div>`).join("");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    top.forEach((r, i) => {
      const el = track.querySelector(`[data-i="${i}"]`); if (el) el.style.left = pos(r.score) + "%";
      prevOf(r)._prev = pos(r.score);
    });
  }));
  $("#btnNext").textContent = idx + 1 >= Q.length ? tx("Lihat hasil akhir") : tx("Soal berikutnya");
  db.update(`${G()}/state`, { phase: "race" });
  show("s-race");
  autoSchedule($("#btnNext"));
};

/* ---------- Akhir ---------- */
async function finish() {
  autoStop();
  const ranked = ranking();
  await db.set(`${G()}/state`, { phase: "end", total: Q.length });
  idx = Q.length; saveSnap();
  renderAnalysis();
  saveItemStats();
  const tr = teamRanking();
  const podiumOf = nTeams ? tr.map((t) => ({ name: tx`Kelompok ${t.k}`, score: t.score, sub: tx`${t.correct}/${Q.length} soal semua benar · ${t.members}${t.listed ? "/" + t.listed : ""} org` }))
    : ranked.map((r) => ({ name: r.name, score: r.score, sub: tx`${fmtNum(r.correct)}/${Q.length} benar` }));
  const p = [podiumOf[1], podiumOf[0], podiumOf[2]];
  $("#podium").innerHTML = p.map((r, i) => r ? tx`<div class="p${[2, 1, 3][i]}"><div style="font-size:2rem">${["🥈", "🥇", "🥉"][i]}</div><b>${esc(r.name)}</b><div>${r.score} poin</div><div class="muted">${esc(r.sub)}</div></div>` : "").join("");
  ["#finalTeamHead", "#finalTeam", "#finalIndHead"].forEach((id) => $(id).classList.toggle("hidden", !nTeams));
  $("#finalTeam").innerHTML = tx`<tr><th>#</th><th>Kelompok</th><th>Skor</th><th>Soal semua benar</th><th>Anggota</th></tr>` +
    tr.map((t, i) => tx`<tr><td>${i + 1}</td><td>Kelompok ${t.k}</td><td>${t.score}</td><td>${t.correct}/${Q.length}</td><td>${esc(memberNames(t.k).join(", "))}</td></tr>`).join("");
  $("#final").innerHTML = tx`<tr><th>#</th><th>Nama / NIM</th>${nTeams ? tx("<th>Kelompok</th>") : ""}<th>Skor</th><th>Benar</th><th>Nilai (0-100)</th></tr>` +
    ranked.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td>${nTeams ? `<td>${r.team || "-"}</td>` : ""}<td>${r.score}</td><td>${fmtNum(r.correct)}/${Q.length}</td><td>${Math.round(r.correct / Q.length * 100)}</td></tr>`).join("");
  $("#saveBox").classList.toggle("hidden", !allowed);
  rekap.prefillSave(curCourse, rekapId);
  show("s-end");
  // simpan ke rekap otomatis (sekali per sesi); dosen tetap bisa mengubah mata kuliah/tanggal lalu menyimpan ulang
  if (allowed && !rekapId && ranked.length && $("#saveCourse").value.trim()) {
    rekapId = await rekap.save(title, Q.length, rekapRows(), true);
    saveSnap();
  }
}

// huruf B/S internal tampil T/F dalam bahasa Inggris; huruf opsi A-D tidak berubah
const showAns = (q, a) => (q.tf || q.tfr ? tfLetter(a) : a);
$("#btnCsv").onclick = () => {
  const ranked = ranking();
  const K = nTeams ? [tx("Kelompok")] : [], KE = nTeams ? [""] : [];
  const head = [tx("Peringkat"), tx("Nama/NIM"), ...K, tx("Skor"), tx("Jumlah benar"), tx("Nilai 0-100"), ...Q.map((_, i) => "S" + (i + 1)),
    ...Q.map((_, i) => "J" + (i + 1)), ...Q.map((_, i) => "W" + (i + 1) + tx(" (detik)"))];
  const rows = ranked.map((r, i) => [i + 1, r.name, ...(nTeams ? [r.team || ""] : []), r.score, csvNum(r.correct), Math.round(r.correct / Q.length * 100), ...Q.map((_, j) => csvNum(r.perQ[j] ?? 0)),
    ...Q.map((_, j) => showAns(Q[j], (r.ans && r.ans[j]) || "-")), ...Q.map((_, j) => (r.sec && r.sec[j]) || "")]);
  const keyRow = ["", tx("KUNCI"), ...KE, "", "", "", ...Q.map(() => ""), ...Q.map((q) => showAns(q, keyLabel(q))), ...Q.map(() => "")];
  const teamRows = nTeams ? [[], [tx("Peringkat kelompok"), tx("Kelompok"), tx("Skor kelompok"), tx("Soal semua benar"), tx("Jumlah anggota"), tx("Anggota"), ...Q.map((_, i) => "S" + (i + 1))],
    ...teamRanking().map((t, i) => [i + 1, t.k, t.score, t.correct, t.members, memberNames(t.k).join(", "), ...Q.map((_, j) => t.perQ[j] ?? 0)])] : [];
  const csv = [head, ...rows, keyRow, ...teamRows].map((row) => row.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
  a.download = `${isEN ? "results" : "hasil"}-${title.replace(/[^\w-]+/g, "_")}-${pin}.csv`; a.click();
  csvDone = true;
};

const rekapRows = () => ranking().map((r) => ({ name: r.name, score: r.score, correct: r.correct, nilai: Math.round(r.correct / Q.length * 100), ...(r.team ? { team: r.team } : {}) }));
$("#btnSaveRekap").onclick = async () => { const id = await rekap.save(title, Q.length, rekapRows()); if (id) { rekapId = id; saveSnap(); } };

// Tutup soal sebelum waktu habis / akhiri kuis di tengah jalan
$("#btnCloseQ").onclick = () => (Q[idx] && Q[idx].tfr && !curStep ? openReasons() : endQuestion());
document.querySelectorAll(".endEarly").forEach((b) => (b.onclick = () => {
  if (idx < Q.length - 1 && !confirm(tx`Akhiri kuis setelah soal ${idx + 1} dari ${Q.length}? Nilai dihitung dari ${idx + 1} soal yang sudah dimainkan.`)) return;
  autoStop(); Q = Q.slice(0, idx + 1); finish();
}));

$("#btnClose").onclick = async () => {
  if (!confirm(tx("Hapus data sesi ini dari database online? Unduh CSV terlebih dahulu bila belum."))) return;
  await db.set(G(), null); closed = true;
  $("#btnClose").disabled = true; $("#btnClose").textContent = tx("Sesi ditutup");
};

/* ---------- Kembali ke beranda ---------- */
async function goHome(askCsv) {
  if (askCsv && !csvDone && !confirm(tx("Hasil kuis ini belum diunduh (CSV). Tetap kembali ke beranda? Hasil akan hilang."))) return;
  clearInterval(tick);
  if (unsubAns) { unsubAns(); unsubAns = null; }
  if (unsubPlayers) { unsubPlayers(); unsubPlayers = null; }
  if (pin && !closed) { try { await db.set(G(), null); } catch {} } // data sesi online dibersihkan
  autoStop(); Q = []; pickInfo = ""; pendingUsed = null; idx = -1; pin = ""; players = {}; csvDone = false; closed = false; rekapId = null; ending = false; scored = -1; sessDesc = "";
  clearSnap(); $("#analysis").classList.add("hidden");
  for (const k of Object.keys(res)) delete res[k];
  for (const k of Object.keys(T)) delete T[k];
  $("#btnClose").disabled = false; $("#btnClose").textContent = tx("Tutup sesi & hapus data online");
  $("#chips").innerHTML = ""; $("#nPlayers").textContent = "0"; $("#btnStart").disabled = true;
  msg("");
  show("s-setup");
  window.scrollTo(0, 0);
}
$("#btnHome").onclick = () => goHome(true);
$("#btnLobbyBack").onclick = () => goHome(false);

/* ---------- Pemulihan sesi (tab dosen ter-refresh/tertutup) ----------
 Rekap skor ada di memori tab dosen; salinannya disimpan di localStorage laptop dosen (kunci jawaban tidak dikirim ke mana pun). */
let scored = -1;
const SNAP = "kuislive_session";
function saveSnap() {
  if (!pin) return;
  try {
    localStorage.setItem(SNAP, JSON.stringify({ pin, title, Q, idx, scored, res, T, limitMs, showText, nTeams, teamScoreMode, vehicle, teamList, useFileTime,
      requireNim, curCourse, sessDesc, csvDone, autoSec, rekapId, curBankId, savedAt: Date.now() }));
  } catch {}
}
function clearSnap() { localStorage.removeItem(SNAP); }

async function checkResume() {
  let s; try { s = JSON.parse(localStorage.getItem(SNAP) || "null"); } catch { s = null; }
  if (!s || !s.pin || Date.now() - s.savedAt > 12 * 3600e3) return clearSnap();
  let host = null, st = null;
  try { host = await db.get(`games/${s.pin}/host`); st = await db.get(`games/${s.pin}/state`); } catch {}
  if (!host || host !== db.uid() || !st) return clearSnap(); // sesi sudah ditutup atau milik akun lain
  const where = st.phase === "lobby" ? tx("di lobi") : st.phase === "end" ? tx("sudah selesai") : tx`soal ${Math.min(s.Q.length, (st.idx ?? s.idx) + 1)} dari ${s.Q.length}`;
  $("#resumeInfo").textContent = tx`Ada sesi yang terputus: "${s.title}", PIN ${s.pin}, ${where}, ${Object.keys(s.res || {}).length} peserta.`;
  $("#resumeBox").classList.remove("hidden");
  $("#btnResume").onclick = () => { $("#resumeBox").classList.add("hidden"); resume(s, st); };
  $("#btnDiscard").onclick = async () => {
    $("#resumeBox").classList.add("hidden"); clearSnap();
    try { await db.set(`games/${s.pin}`, null); } catch {}
  };
}

async function resume(s, st) {
  ({ pin, title, Q, idx, scored, limitMs, showText, nTeams, teamScoreMode, vehicle, teamList = null, useFileTime = false, requireNim, curCourse, sessDesc, csvDone } = s);
  rekapId = s.rekapId || null; curBankId = s.curBankId || null;
  autoSec = s.autoSec || 0; autoPaused = false;
  for (const k of Object.keys(res)) delete res[k];
  for (const k of Object.keys(T)) delete T[k];
  Object.assign(res, s.res || {}); Object.assign(T, s.T || {});
  ending = false;
  players = (await db.get(`${G()}/players`)) || {};
  if (st.phase === "lobby") return openLobby();
  subscribePlayers();
  if (st.phase === "end" || idx >= Q.length) { idx = Q.length - 1; return finish(); }
  idx = st.idx;
  if (st.phase === "question") {
    curStart = st.startAt; curStep = st.step === 2 ? st.tfMs : 0; showQuestion(); watchQuestion("q" + idx); return;
  }
  // reveal / race
  if (scored !== idx) return endQuestion(); // terputus sebelum skor soal ini tersimpan
  $("#btnToRace").onclick();
}

/* ---------- Hapus otomatis data sesi lama ----------
 Sesi live (nama, NIM, jawaban) yang dibuat lebih dari 7 hari lalu dihapus saat layar dosen dibuka, sesuai pemberitahuan privasi.
 Rekap nilai yang sudah disimpan tidak terpengaruh. */
const KEEP_DAYS = 7;
let cleaned = false;
async function cleanOldSessions() {
  if (cleaned) return; cleaned = true;
  try {
    const old = await db.keysBefore("games", "created", Date.now() + db.serverOffset() - KEEP_DAYS * 864e5);
    let n = 0;
    for (const k of old) { if (k === pin) continue; try { await db.set(`games/${k}`, null); n++; } catch {} }
    if (n) console.info(`Kuis Live: ${n} sesi lama (> ${KEEP_DAYS} hari) dihapus.`);
  } catch (e) { console.warn("Pembersihan sesi lama gagal", e); }
}

/* ---------- Analisis butir soal ----------
 p = proporsi peserta yang menjawab benar (tingkat kesukaran); D = p kelompok atas 27% - p kelompok bawah 27% (daya beda). */
function itemStats() {
  const rs = Object.values(res);
  const n = rs.length, k = Math.max(1, Math.round(n * 0.27));
  const sorted = rs.slice().sort((a, b) => b.correct - a.correct || b.score - a.score);
  const up = sorted.slice(0, k), lo = sorted.slice(-k);
  const pOf = (g, j) => g.length ? g.reduce((s, r) => s + (r.perQ[j] || 0), 0) / g.length : 0;
  return Q.map((q, j) => {
    const labels = q.tf ? ["B", "S"] : q.tfr ? ["Benar", "Salah", ...LETTERS.slice(0, q.options.length)] : LETTERS.slice(0, q.options.length);
    const cnt = Object.fromEntries([...labels, "-"].map((l) => [l, 0]));
    // lebih dari satu jawaban: hitung per huruf yang dipilih (satu peserta bisa menyumbang ke beberapa huruf)
    // B/S + alasan: "S-C" dihitung sebagai Salah dan C
    const toks = (a) => a === "-" || q.tf ? [a] : q.tfr ? [a[0] === "B" ? "Benar" : "Salah", a.slice(2)] : a.split("");
    let tfOnly = 0;
    rs.forEach((r) => { const a = (r.ans && r.ans[j]) || "-"; toks(a).forEach((l) => (cnt[l] = (cnt[l] || 0) + 1));
      if (q.tfr && a !== "-" && a[0] === "BS"[q.tfKey] && a !== keyLabel(q)) tfOnly++; });
    const p = pOf(rs, j), D = pOf(up, j) - pOf(lo, j), key = keyLabel(q), keyToks = toks(key);
    const flags = [];
    if (n) {
      if (D < 0) flags.push(tx("D negatif: cek kunci"));
      else if (D < 0.2) flags.push(tx("daya beda rendah"));
      if (p > 0.9) flags.push(tx("terlalu mudah"));
      if (p < 0.25) flags.push(tx("terlalu sulit / cek kunci"));
      if (q.tfr && tfOnly) flags.push(tx`${tfOnly} peserta tepat B/S tetapi alasan salah`);
      const dead = labels.filter((l) => !keyToks.includes(l) && !(q.tfr && (l === "Benar" || l === "Salah")) && cnt[l] / n < 0.05);
      if (!q.tf && dead.length) flags.push(tx`pengecoh ${dead.join(", ")} hampir tak dipilih`);
    }
    return { j, q, labels, cnt, p, D, key, keyToks, flags, n };
  });
}
// simpan p dan D tiap soal ke bank (sekali per sesi); ditandai bila n >= 10 dan D negatif atau p sangat rendah
let statsSaved = null;
async function saveItemStats() {
  if (!allowed || !curBankId || !bank[curBankId] || statsSaved === pin) return;
  const st = itemStats(); if (!st.length || !st[0].n) return;
  const upd = {};
  for (const x of st) {
    const flag = x.n >= 10 ? (x.D < 0 ? "D negatif (cek kunci)" : x.p < 0.2 ? "terlalu sulit / cek kunci" : x.p > 0.95 ? "terlalu mudah" : x.D < 0.1 ? "daya beda rendah" : "") : "";
    upd[`stats/${statKey(x.q)}`] = { p: Math.round(x.p * 100) / 100, D: Math.round(x.D * 100) / 100, n: x.n, at: TS, flag };
  }
  try { await db.update(`bank/${curBankId}`, upd); statsSaved = pin; } catch (e) { console.warn("Gagal menyimpan statistik butir", e); }
}
function renderAnalysis() {
  const st = itemStats(), n = Object.keys(res).length;
  $("#anNote").textContent = tx`${n} peserta. p = proporsi benar (0,3-0,7 ideal); D = daya beda (≥0,3 baik, 0,2-0,3 cukup, <0,2 perlu perbaikan, negatif = cek kunci). Soal lebih dari satu jawaban: p memakai nilai sebagian, sebaran menghitung tiap huruf yang dipilih.` +
    (n < 20 ? tx(" Peserta kurang dari 20: angka D belum stabil, baca sebagai petunjuk awal.") : "");
  const f2 = (x) => dec(x.toFixed(2));
  $("#anTable").innerHTML = tx`<tr><th>#</th><th>Soal</th><th>Kunci</th><th>p</th><th>D</th><th>Sebaran jawaban</th><th>Catatan</th></tr>` +
    st.map((x) => `<tr><td>${x.j + 1}</td><td class="antext" title="${esc(x.q.text)}">${esc(x.q.text)}</td><td>${showAns(x.q, x.key)}</td><td>${f2(x.p)}</td><td>${f2(x.D)}</td>
      <td style="white-space:nowrap">${[...x.labels, "-"].map((l) => `<span class="${l !== "-" && x.keyToks.includes(l) ? "okc" : ""}">${l === "-" ? tx("kosong") : x.q.tf ? tfLetter(l) : tfWord(l)}:${x.cnt[l] || 0}</span>`).join(" ")}</td>
      <td>${x.flags.map((f) => `<span class="warnchip">${esc(f)}</span>`).join(" ")}</td></tr>`).join("");
}
$("#btnAnalysis").onclick = () => $("#analysis").classList.toggle("hidden");
$("#btnAnCsv").onclick = () => {
  const st = itemStats();
  const head = ["No", tx("Soal"), tx("Kunci"), tx("p (kesukaran)"), tx("D (daya beda)"), "A", "B", "C", "D", tx("Benar (B/S)"), tx("Salah (B/S)"), tx("Kosong"), tx("Catatan")];
  const rows = st.map((x) => [x.j + 1, x.q.text, showAns(x.q, x.key), x.p.toFixed(2).replace(".", ","), x.D.toFixed(2).replace(".", ","),
    ...(x.q.tf ? ["", "", "", "", x.cnt.B, x.cnt.S] : ["A", "B", "C", "D"].map((l) => x.cnt[l] ?? "").concat(x.q.tfr ? [x.cnt.Benar, x.cnt.Salah] : ["", ""])), x.cnt["-"], x.flags.join("; ")]);
  const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
  a.download = `${isEN ? "item-analysis" : "analisis"}-${title.replace(/[^\w-]+/g, "_")}-${pin}.csv`; a.click();
};

/* ---------- Cadangan: bank soal + rekap nilai dalam satu file JSON ----------
 File ini berisi kunci jawaban dan data mahasiswa: simpan di tempat aman, jangan diunggah ke repo. */
$("#btnBackup").onclick = async () => {
  const data = { app: "kuis-live", version: 1, exported: new Date().toISOString(), bank: (await db.get("bank")) || {}, rekap: (await db.get("rekap")) || {} };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  const d = new Date(); a.download = `kuislive-cadangan-${new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)}.json`; a.click();
  $("#backupMsg").textContent = tx`Tersimpan: ${Object.keys(data.bank).length} kuis, ${Object.keys(data.rekap).length} rekap. Simpan file ini di tempat aman (berisi kunci jawaban dan data mahasiswa).`;
};
$("#restoreFile").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== "kuis-live" || typeof d.bank !== "object" || typeof d.rekap !== "object") throw new Error(tx("Bukan file cadangan Kuis Live."));
    const nb = Object.keys(d.bank).filter((id) => !bank[id]), nr = Object.keys(d.rekap);
    // tambahkan yang belum ada; kuis dengan id sama tidak ditimpa
    if (nb.length) await db.update("bank", Object.fromEntries(nb.map((id) => [id, d.bank[id]])));
    const cur = (await db.get("rekap")) || {}, newR = nr.filter((id) => !cur[id]);
    if (newR.length) await db.update("rekap", Object.fromEntries(newR.map((id) => [id, d.rekap[id]])));
    $("#backupMsg").textContent = tx`Dipulihkan: ${nb.length} kuis dan ${newR.length} rekap baru (yang sudah ada tidak ditimpa).`;
  } catch (err) { $("#backupMsg").textContent = tx("Gagal memulihkan: ") + (err.code || err.message); }
};
