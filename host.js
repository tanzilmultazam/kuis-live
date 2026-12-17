import { connect, mode, TS } from "./db.js";
import { $, esc, show, SHAPES, LETTERS, points, parseQuestions } from "./common.js";

const db = await connect({ owner: true });
if (mode === "demo") $("#demoBanner").classList.remove("hidden");

let Q = [], limitMs = 5000, pin = "", title = "", idx = -1;
let players = {};            // uid -> {name}
const res = {};              // uid -> {name, score, correct, timeMs, perQ: []}
let unsubAns = null, tick = null, ending = false, curStart = 0;
const G = () => `games/${pin}`;

/* ---------- Setup ---------- */
const saved = localStorage.getItem("kuislive_soal");
if (saved) $("#paste").value = saved;
$("#file").onchange = async (e) => { const f = e.target.files[0]; if (f) $("#paste").value = await f.text(); };

$("#btnCreate").onclick = async () => {
  try { Q = parseQuestions($("#paste").value); }
  catch (err) { $("#setupMsg").textContent = err.message; return; }
  localStorage.setItem("kuislive_soal", $("#paste").value);
  limitMs = Number($("#limit").value) * 1000;
  title = $("#title").value.trim() || "Kuis";
  $("#btnCreate").disabled = true; $("#setupMsg").textContent = "Membuat sesi...";
  try {
    for (let i = 0; i < 20; i++) {
      pin = String(Math.floor(100000 + Math.random() * 900000));
      if (!(await db.get(`${G()}/host`))) break;
    }
    await db.set(`${G()}/host`, db.uid());
    await db.update(G(), { title, created: TS, state: { phase: "lobby", total: Q.length } });
  } catch (err) {
    $("#setupMsg").textContent = "Gagal membuat sesi: " + err.message; $("#btnCreate").disabled = false; return;
  }
  openLobby();
};

function joinUrl() {
  const base = location.href.replace(/host\.html.*$/, "").split("?")[0];
  return `${base}index.html?pin=${pin}${mode === "demo" ? "&demo=1" : ""}`;
}

function openLobby() {
  $("#lobbyTitle").textContent = `${title} (${Q.length} soal, ${limitMs / 1000} detik/soal)`;
  $("#pin").textContent = pin;
  const url = joinUrl();
  $("#joinUrl").textContent = url.replace(/^https?:\/\//, "");
  try { const qr = qrcode(0, "M"); qr.addData(url); qr.make(); $("#qr").innerHTML = qr.createSvgTag({ scalable: true, margin: 2 }); } catch { $("#qr").textContent = ""; }
  db.on(`${G()}/players`, (v) => {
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
    if (a && typeof a.c === "number") {
      const el = a.at - curStart;
      if (el <= limitMs + 500) {
        answered = true; dist[a.c] = (dist[a.c] || 0) + 1;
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
  const head = ["Peringkat", "Nama/NIM", "Skor", "Jumlah benar", "Nilai 0-100", ...Q.map((_, i) => "S" + (i + 1))];
  const rows = ranked.map((r, i) => [i + 1, r.name, r.score, r.correct, Math.round(r.correct / Q.length * 100), ...Q.map((_, j) => r.perQ[j] ?? 0)]);
  const csv = [head, ...rows].map((row) => row.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
  a.download = `hasil-${title.replace(/[^\w-]+/g, "_")}-${pin}.csv`; a.click();
};

$("#btnClose").onclick = async () => {
  if (!confirm("Hapus data sesi ini dari database online? Unduh CSV terlebih dahulu bila belum.")) return;
  await db.set(G(), null);
  $("#btnClose").disabled = true; $("#btnClose").textContent = "Sesi ditutup";
};
