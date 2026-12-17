import { connect, mode, TS } from "./db.js?v=6";
import { $, esc, show, SHAPES, LETTERS, points, parseQuestions, lengthBias, biasText, TEMPLATE, PROMPT } from "./common.js?v=8";

const db = await connect({ owner: true });
if (mode === "demo") $("#demoBanner").classList.remove("hidden");

let Q = [], limitMs = 15000, showText = false, pin = "", title = "", idx = -1;
let players = {};            // uid -> {name}
const res = {};              // uid -> {name, score, correct, timeMs, perQ: []}
let unsubAns = null, tick = null, ending = false, curStart = 0;
let unsubPlayers = null, csvDone = false, closed = false;
const G = () => `games/${pin}`;

/* ---------- Bank soal & editor ---------- */
let editingId = null, unsubBank = null, bank = {};
const B = () => "bank"; // satu bank bersama untuk akun dosen yang diizinkan
let allowed = false;
const msg = (t) => ($("#setupMsg").textContent = t);

function openEditor(id) {
  editingId = id || null;
  const q = id ? bank[id] : null;
  $("#editorTitle").textContent = q ? "Edit kuis" : "Kuis baru";
  $("#title").value = q ? q.title : "";
  $("#paste").value = q ? q.csv : "";
  msg("");
  $("#editor").classList.remove("hidden");
  $("#editor").scrollIntoView({ behavior: "smooth" });
}

async function renderAuth() {
  const u = db.user();
  allowed = false;
  if (unsubBank) { unsubBank(); unsubBank = null; }
  bank = {};
  if (u.google) {
    try { await db.get(B()); allowed = true; }
    catch {
      const email = u.email;
      await db.signOut();
      $("#authInfo").textContent = `Akun ${email} tidak diizinkan memakai layar dosen.`;
    }
  }
  if (allowed) $("#authInfo").textContent = `Masuk sebagai ${u.email}`;
  else if (!u.google && !$("#authInfo").textContent.includes("tidak diizinkan")) $("#authInfo").textContent = "";
  $("#btnLogin").classList.toggle("hidden", allowed);
  $("#btnLogout").classList.toggle("hidden", !allowed);
  document.querySelectorAll("#btnNew, #importFiles").forEach((el) => (el.closest("label") || el).classList.toggle("hidden", !allowed));
  if (!allowed) $("#editor").classList.add("hidden");
  if (allowed) unsubBank = db.on(B(), (v) => { bank = v || {}; renderBank(); });
  else renderBank();
}

const biasCache = {};
function biasOf(csv) {
  if (!(csv in biasCache)) { try { biasCache[csv] = biasText(lengthBias(parseQuestions(csv))); } catch { biasCache[csv] = ""; } }
  return biasCache[csv];
}

function renderBank() {
  const items = Object.entries(bank).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
  $("#bankHint").textContent = !allowed
    ? "Layar dosen hanya untuk akun yang diizinkan. Silakan masuk dengan Google."
    : items.length ? "" : "Bank soal masih kosong. Klik + Kuis baru atau Impor file CSV.";
  $("#bankTable").classList.toggle("hidden", !items.length);
  $("#bankBody").innerHTML = items.map(([id, q]) => `<tr>
    <td><b>${esc(q.title)}</b>${biasOf(q.csv) ? ` <span class="warnchip" title="${esc(biasOf(q.csv))}">⚠ kunci terpanjang</span>` : ""}</td><td>${q.n || "?"}</td>
    <td class="muted">${q.updated ? new Date(q.updated).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : ""}</td>
    <td style="text-align:right;white-space:nowrap">
      <button class="btn" data-act="play" data-id="${id}">Mainkan</button>
      <button class="btn ghost" data-act="edit" data-id="${id}">Edit</button>
      <button class="btn ghost" data-act="del" data-id="${id}">Hapus</button>
    </td></tr>`).join("");
}

$("#bankBody").onclick = async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const id = b.dataset.id, q = bank[id]; if (!q) return;
  if (b.dataset.act === "edit") openEditor(id);
  if (b.dataset.act === "del" && confirm(`Hapus kuis "${q.title}" dari bank soal?`)) await db.set(`${B()}/${id}`, null);
  if (b.dataset.act === "play") {
    try { await startSession(parseQuestions(q.csv), q.title); }
    catch (err) { alert("Soal tidak valid: " + err.message); }
  }
};

$("#btnLogin").onclick = async () => {
  $("#authInfo").textContent = "";
  try { await db.signInGoogle(); await renderAuth(); }
  catch (err) { $("#authInfo").textContent = "Gagal masuk: " + (err.code || err.message); }
};
$("#btnLogout").onclick = async () => { await db.signOut(); renderAuth(); };
$("#btnNew").onclick = () => openEditor(null);
function download(text, name, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type }));
  a.download = name; a.click();
}
document.querySelectorAll(".btnTemplate").forEach((b) => (b.onclick = (e) => { e.preventDefault(); download(TEMPLATE, "template-soal-kuis-live.csv", "text/csv"); }));
document.querySelectorAll(".btnPrompt").forEach((b) => (b.onclick = (e) => { e.preventDefault(); download(PROMPT, "prompt-buat-soal-kuis-live.md", "text/markdown"); }));
$("#btnCancel").onclick = () => { $("#editor").classList.add("hidden"); editingId = null; };
$("#file").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $("#paste").value = await f.text();
  if (!$("#title").value.trim()) $("#title").value = titleFromFile(f.name);
  e.target.value = "";
};

const titleFromFile = (n) => n.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function saveQuiz(id, title, csv) {
  const limit = Number($("#limit").value);
  const qs = parseQuestions(csv); // validasi dulu
  await db.set(`${B()}/${id}`, { title, limit, csv, n: qs.length, updated: TS });
  return { n: qs.length, warn: biasText(lengthBias(qs)) };
}

$("#btnSave").onclick = async () => {
  const t = $("#title").value.trim();
  if (!t) return msg("Isi judul kuis.");
  try {
    const id = editingId || newId();
    const { n, warn } = await saveQuiz(id, t, $("#paste").value);
    editingId = id; $("#editorTitle").textContent = "Edit kuis"; msg(`Tersimpan: ${n} soal.` + (warn ? "\n" + warn : ""));
  } catch (err) { msg(err.message); }
};

$("#importFiles").onchange = async (e) => {
  if (!allowed) { e.target.value = ""; return; }
  const out = [];
  for (const f of e.target.files) {
    try { const { n, warn } = await saveQuiz(newId(), titleFromFile(f.name), await f.text()); out.push(`✔ ${f.name}: ${n} soal` + (warn ? "\n   " + warn : "")); }
    catch (err) { out.push(`✖ ${f.name}: ${err.message}`); }
  }
  e.target.value = "";
  alert("Hasil impor:\n" + out.join("\n"));
};

$("#btnCreate").onclick = async () => {
  let qs;
  try { qs = parseQuestions($("#paste").value); } catch (err) { return msg(err.message); }
  await startSession(qs, $("#title").value.trim() || "Kuis");
};

async function startSession(qs, t) {
  Q = qs; title = t;
  limitMs = Number($("#limit").value) * 1000; showText = $("#showOnPhone").checked;
  msg("Membuat sesi...");
  try {
    for (let i = 0; i < 20; i++) {
      pin = String(Math.floor(100000 + Math.random() * 900000));
      if (!(await db.get(`${G()}/host`))) break;
    }
    await db.set(`${G()}/host`, db.uid());
    await db.update(G(), { title, created: TS, state: { phase: "lobby", total: Q.length } });
  } catch (err) { msg("Gagal membuat sesi: " + err.message); return; }
  openLobby();
}

// Pengaturan sesi diingat di browser ini
try {
  const ps = JSON.parse(localStorage.getItem("kuislive_settings") || "{}");
  if (ps.limit) $("#limit").value = String(ps.limit);
  if (typeof ps.show === "boolean") $("#showOnPhone").checked = ps.show;
} catch {}
const saveSettings = () => localStorage.setItem("kuislive_settings", JSON.stringify({ limit: Number($("#limit").value), show: $("#showOnPhone").checked }));
$("#limit").onchange = saveSettings; $("#showOnPhone").onchange = saveSettings;

renderAuth();

function joinUrl() {
  const base = location.href.replace(/host\.html.*$/, "").split("?")[0];
  return `${base}index.html?pin=${pin}${mode === "demo" ? "&demo=1" : ""}`;
}

function openLobby() {
  $("#lobbyTitle").textContent = `${title} (${Q.length} soal, ${limitMs / 1000} detik/soal, soal ${showText ? "tampil" : "tidak tampil"} di HP)`;
  $("#pin").textContent = pin;
  const url = joinUrl();
  $("#joinUrl").textContent = url.replace(/^https?:\/\//, "");
  try { const qr = qrcode(0, "M"); qr.addData(url); qr.make(); $("#qr").innerHTML = qr.createSvgTag({ scalable: true, margin: 2 }); } catch { $("#qr").textContent = ""; }
  unsubPlayers = db.on(`${G()}/players`, (v) => {
    players = v || {};
    for (const [u, p] of Object.entries(players)) if (!res[u]) res[u] = { name: p.name, score: 0, correct: 0, timeMs: 0, perQ: [] };
    const names = Object.values(players).map((p) => p.name);
    $("#nPlayers").textContent = names.length;
    $("#chips").innerHTML = names.map((n) => `<span class="chip">${esc(n)}</span>`).join("");
    $("#btnStart").disabled = names.length === 0;
  });
  show("s-lobby");
}

/* ---------- Soal ---------- */
$("#btnStart").onclick = () => nextQuestion();
$("#btnNext").onclick = () => nextQuestion();

async function nextQuestion() {
  idx++;
  if (idx >= Q.length) return finish();
  const q = Q[idx], qKey = "q" + idx;
  ending = false; curStart = 0;
  $("#qNum").textContent = `Soal ${idx + 1} dari ${Q.length}`;
  $("#qText").textContent = q.text;
  $("#qOpts").innerHTML = q.options.map((o, i) => `<div class="opt c${i}"><span class="shape">${SHAPES[i]}</span>${esc(o)}</div>`).join("");
  $("#nAns").textContent = "0"; $("#countdown").textContent = limitMs / 1000;
  $("#timerBar").style.width = "100%";
  show("s-question");
  await db.set(`${G()}/state`, {
    phase: "question", idx, qKey, total: Q.length, limitMs, nOpt: q.options.length,
    labels: q.tf ? ["BENAR", "SALAH"] : LETTERS.slice(0, q.options.length), startAt: TS,
    ...(showText ? { text: q.text, options: q.tf ? null : q.options } : {}),
  });
  curStart = await db.get(`${G()}/state/startAt`);
  if (unsubAns) unsubAns();
  unsubAns = db.on(`${G()}/answers/${qKey}`, (v) => {
    const n = v ? Object.keys(v).length : 0;
    $("#nAns").textContent = n;
    if (n > 0 && n >= Object.keys(players).length) endQuestion();
  });
  clearInterval(tick);
  tick = setInterval(() => {
    const serverNow = Date.now() + db.serverOffset();
    const left = Math.max(0, curStart + limitMs - serverNow);
    $("#countdown").textContent = Math.ceil(left / 1000);
    $("#timerBar").style.width = (left / limitMs * 100) + "%";
    if (left <= 0) endQuestion();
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
    if (a && typeof a.c === "number") {
      const el = a.at - curStart;
      if (el <= limitMs + 500) {
        answered = true; dist[a.c] = (dist[a.c] || 0) + 1;
        r.ans[idx] = q.tf ? ["B", "S"][a.c] : LETTERS[a.c];
        r.sec[idx] = (Math.max(0, el) / 1000).toFixed(1).replace(".", ",");
        ok = a.c === q.correct;
        if (ok) { pts = points(el, limitMs); r.correct++; r.timeMs += Math.max(0, el); }
      }
    }
    r.score += pts; r.perQ[idx] = ok ? 1 : 0;
    r._last = { ok, pts, answered };
  }
  const ranked = ranking();
  ranked.forEach((r, i) => {
    scoreUpd[r.uid] = { name: r.name, score: r.score, correct: r.correct, rank: i + 1, of: ranked.length, last: res[r.uid]._last };
  });
  await db.update(G(), { scores: scoreUpd, state: { phase: "reveal", idx, qKey, total: Q.length, correct: q.correct, nOpt: q.options.length } });

  $("#rNum").textContent = `Soal ${idx + 1} dari ${Q.length}`;
  $("#rText").textContent = q.text;
  $("#rOpts").innerHTML = q.options.map((o, i) => `<div class="opt c${i} ${i === q.correct ? "" : "dim"}"><span class="shape">${i === q.correct ? "✔" : SHAPES[i]}</span>${esc(o)}</div>`).join("");
  const mx = Math.max(1, ...dist);
  $("#rBar").innerHTML = dist.map((n, i) => `<div class="c${i}" style="height:${28 + n / mx * 140}px">${n}</div>`).join("");
  $("#rExpl").textContent = q.expl || "";
  show("s-reveal");
}

function ranking() {
  return Object.entries(res).map(([uid, r]) => ({ uid, ...r }))
    .sort((a, b) => b.score - a.score || b.correct - a.correct || a.timeMs - b.timeMs || a.name.localeCompare(b.name));
}

/* ---------- Pacuan ---------- */
$("#btnToRace").onclick = () => {
  const ranked = ranking(), top = ranked.slice(0, 10);
  const maxPossible = Math.max(1, (idx + 1) * 1000);
  $("#raceInfo").textContent = `Setelah soal ${idx + 1} dari ${Q.length} · 10 teratas dari ${ranked.length}`;
  const track = $("#track");
  track.innerHTML = top.map((r, i) => `<div class="lane"><span class="rk">${i + 1}</span><div class="horse" data-u="${r.uid}" style="left:${r._prev || 0}%"><span class="h">🏇</span><span class="lbl">${esc(r.name)} · ${r.score}</span></div><div class="finish"></div></div>`).join("");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    top.forEach((r) => {
      const pos = Math.min(78, 3 + (r.score / maxPossible) * 75);
      const el = track.querySelector(`[data-u="${r.uid}"]`); if (el) el.style.left = pos + "%";
      res[r.uid]._prev = pos;
    });
  }));
  // simpan posisi juga untuk yang di luar 10 besar
  ranked.slice(10).forEach((r) => { res[r.uid]._prev = Math.min(78, 3 + (r.score / maxPossible) * 75); });
  $("#btnNext").textContent = idx + 1 >= Q.length ? "Lihat hasil akhir" : "Soal berikutnya";
  db.update(`${G()}/state`, { phase: "race" });
  show("s-race");
};

/* ---------- Akhir ---------- */
async function finish() {
  const ranked = ranking();
  await db.set(`${G()}/state`, { phase: "end", total: Q.length });
  const p = [ranked[1], ranked[0], ranked[2]];
  $("#podium").innerHTML = p.map((r, i) => r ? `<div class="p${[2, 1, 3][i]}"><div style="font-size:2rem">${["🥈", "🥇", "🥉"][i]}</div><b>${esc(r.name)}</b><div>${r.score} poin</div><div class="muted">${r.correct}/${Q.length} benar</div></div>` : "").join("");
  $("#final").innerHTML = `<tr><th>#</th><th>Nama / NIM</th><th>Skor</th><th>Benar</th><th>Nilai (0-100)</th></tr>` +
    ranked.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${r.score}</td><td>${r.correct}/${Q.length}</td><td>${Math.round(r.correct / Q.length * 100)}</td></tr>`).join("");
  show("s-end");
}

$("#btnCsv").onclick = () => {
  const ranked = ranking();
  const head = ["Peringkat", "Nama/NIM", "Skor", "Jumlah benar", "Nilai 0-100", ...Q.map((_, i) => "S" + (i + 1)),
    ...Q.map((_, i) => "J" + (i + 1)), ...Q.map((_, i) => "W" + (i + 1) + " (detik)")];
  const rows = ranked.map((r, i) => [i + 1, r.name, r.score, r.correct, Math.round(r.correct / Q.length * 100), ...Q.map((_, j) => r.perQ[j] ?? 0),
    ...Q.map((_, j) => (r.ans && r.ans[j]) || "-"), ...Q.map((_, j) => (r.sec && r.sec[j]) || "")]);
  const keyRow = ["", "KUNCI", "", "", "", ...Q.map(() => ""), ...Q.map((q) => q.tf ? ["B", "S"][q.correct] : LETTERS[q.correct]), ...Q.map(() => "")];
  const csv = [head, ...rows, keyRow].map((row) => row.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
  a.download = `hasil-${title.replace(/[^\w-]+/g, "_")}-${pin}.csv`; a.click();
  csvDone = true;
};

$("#btnClose").onclick = async () => {
  if (!confirm("Hapus data sesi ini dari database online? Unduh CSV terlebih dahulu bila belum.")) return;
  await db.set(G(), null); closed = true;
  $("#btnClose").disabled = true; $("#btnClose").textContent = "Sesi ditutup";
};

/* ---------- Kembali ke beranda ---------- */
async function goHome(askCsv) {
  if (askCsv && !csvDone && !confirm("Hasil kuis ini belum diunduh (CSV). Tetap kembali ke beranda? Hasil akan hilang.")) return;
  clearInterval(tick);
  if (unsubAns) { unsubAns(); unsubAns = null; }
  if (unsubPlayers) { unsubPlayers(); unsubPlayers = null; }
  if (pin && !closed) { try { await db.set(G(), null); } catch {} } // data sesi online dibersihkan
  Q = []; idx = -1; pin = ""; players = {}; csvDone = false; closed = false; ending = false;
  for (const k of Object.keys(res)) delete res[k];
  $("#btnClose").disabled = false; $("#btnClose").textContent = "Tutup sesi & hapus data online";
  $("#chips").innerHTML = ""; $("#nPlayers").textContent = "0"; $("#btnStart").disabled = true;
  msg("");
  show("s-setup");
  window.scrollTo(0, 0);
}
$("#btnHome").onclick = () => goHome(true);
$("#btnLobbyBack").onclick = () => goHome(false);
