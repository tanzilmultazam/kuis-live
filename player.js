import { connect, mode, TS } from "./db.js?v=6";
import { $, esc, show, SHAPES } from "./common.js?v=7";

const db = await connect();
if (mode === "demo") $("#demoBanner").classList.remove("hidden");
const uid = db.uid();
const params = new URLSearchParams(location.search);
if (params.get("pin")) $("#pinIn").value = params.get("pin");
$("#nameIn").value = localStorage.getItem("kuislive_name") || "";

let pin = "", G = "", state = null, myScore = null, answeredKey = null, tick = null;

$("#btnJoin").onclick = async () => {
  const p = $("#pinIn").value.trim(), name = $("#nameIn").value.trim();
  if (!/^\d{6}$/.test(p)) return ($("#joinMsg").textContent = "PIN harus 6 angka.");
  if (name.length < 2) return ($("#joinMsg").textContent = "Isi nama atau NIM.");
  $("#btnJoin").disabled = true; $("#joinMsg").textContent = "Menghubungkan...";
  try {
    if (!(await db.get(`games/${p}/host`))) throw new Error("PIN tidak ditemukan.");
    const existing = await db.get(`games/${p}/players/${uid}`);
    if (!existing) await db.set(`games/${p}/players/${uid}`, { name, at: TS });
    localStorage.setItem("kuislive_name", name);
    start(p, existing ? existing.name : name);
  } catch (e) { $("#joinMsg").textContent = e.message; $("#btnJoin").disabled = false; }
};

function start(p, name) {
  pin = p; G = `games/${p}`;
  $("#me").textContent = name; $("#status").textContent = "PIN " + p;
  show("p-wait");
  db.on(`${G}/scores/${uid}`, (v) => { myScore = v; render(); });
  db.on(`${G}/state`, (v) => { state = v; render(); });
}

function render() {
  const s = state; clearInterval(tick);
  if (!s) { $("#waitMsg").textContent = "Sesi sudah ditutup."; return show("p-wait"); }
  if (s.phase === "lobby") { $("#waitMsg").textContent = "Anda sudah masuk. Tunggu dosen memulai."; return show("p-wait"); }
  if (s.phase === "question") {
    if (answeredKey === s.qKey) return show("p-sent");
    $("#pNum").textContent = `Soal ${s.idx + 1}/${s.total}`;
    const box = $("#pBtns");
    if (box.dataset.k !== s.qKey) {
      box.dataset.k = s.qKey;
      const opts = s.options ? Object.values(s.options) : null;
      $("#pText").textContent = s.text || "";
      $("#pText").classList.toggle("hidden", !s.text);
      box.className = "pbtns n" + s.nOpt + (opts ? " withtext" : "");
      box.innerHTML = Object.values(s.labels || {}).map((l, i) => `<button class="pbtn c${i}" data-i="${i}"><span>${SHAPES[i]} ${esc(l)}</span>${opts ? `<span class="otext">${esc(opts[i])}</span>` : ""}</button>`).join("");
      box.querySelectorAll("button").forEach((b) => (b.onclick = () => answer(s.qKey, Number(b.dataset.i))));
    }
    const upd = () => {
      const left = Math.max(0, s.startAt + s.limitMs - (Date.now() + db.serverOffset()));
      $("#pCount").textContent = Math.ceil(left / 1000);
      if (left <= 0) { clearInterval(tick); box.querySelectorAll("button").forEach((b) => (b.disabled = true)); }
    };
    upd(); tick = setInterval(upd, 100);
    return show("p-q");
  }
  if (s.phase === "reveal" || s.phase === "race") {
    const l = myScore && myScore.last;
    if (!l || !l.answered) { $("#resHead").innerHTML = `<span class="badc">Tidak menjawab</span>`; $("#resPts").textContent = "+0"; }
    else if (l.ok) { $("#resHead").innerHTML = `<span class="okc">Benar!</span>`; $("#resPts").textContent = `+${l.pts}`; }
    else { $("#resHead").innerHTML = `<span class="badc">Salah</span>`; $("#resPts").textContent = "+0"; }
    $("#resRank").textContent = myScore ? `Skor ${myScore.score} · peringkat ${myScore.rank} dari ${myScore.of}` : "";
    return show("p-res");
  }
  if (s.phase === "end") {
    $("#endRank").textContent = myScore ? `#${myScore.rank}` : "-";
    $("#endScore").textContent = myScore ? `${myScore.score} poin · ${myScore.correct}/${s.total} benar` : "";
    return show("p-end");
  }
}

async function answer(qKey, i) {
  if (answeredKey === qKey) return;
  answeredKey = qKey; show("p-sent");
  try { await db.set(`${G}/answers/${qKey}/${uid}`, { c: i, at: TS }); }
  catch (e) { answeredKey = null; $("#status").textContent = "Gagal kirim (waktu habis?)"; render(); }
}
