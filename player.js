import { connect, mode, TS } from "./db.js?v=8";
import { $, esc, show, SHAPES, rulesHtml } from "./common.js?v=18";

const db = await connect();
if (mode === "demo") $("#demoBanner").classList.remove("hidden");
const uid = db.uid();
const params = new URLSearchParams(location.search);
if (params.get("pin")) $("#pinIn").value = params.get("pin");
$("#nameIn").value = localStorage.getItem("kuislive_nama") || "";
$("#nimIn").value = localStorage.getItem("kuislive_nim") || "";

let pin = "", G = "", state = null, myScore = null, answeredKey = null, tick = null;
let me = null, team = 0, nTeams = 0, unsubs = [], editing = false, needNim = true, myNim = "", leaving = false;
// known = false: PIN belum dikenali, kolom NIM disembunyikan dulu agar sesi tanpa NIM tidak sempat menampilkannya
function setNimRequired(req, known = true) {
  needNim = req !== false;
  const show = known && needNim;
  $("#nimBox").classList.toggle("hidden", !show);
  $("#idHint").innerHTML = !known ? "Masukkan PIN dari layar dosen." : needNim ? "Tulis <b>nama lengkap</b> dan <b>NIM lengkap</b> sesuai KRS. Data ini dipakai untuk nilai." : "Tulis <b>nama lengkap</b> Anda.";
  $("#privNim").textContent = known && !needNim ? "nama" : "nama dan NIM";
}
$("#nimIn").oninput = () => $("#nimWarn").classList.toggle("hidden", /^\d*$/.test($("#nimIn").value.trim()));

/* ---------- Pilihan kelompok ---------- */
function renderTeams(n) {
  nTeams = n || 0;
  $("#teamBox").classList.toggle("hidden", !nTeams);
  if (team > nTeams) team = 0;
  $("#teamPick").innerHTML = Array.from({ length: nTeams }, (_, i) =>
    `<button data-t="${i + 1}" class="${team === i + 1 ? "sel" : ""}">${i + 1}</button>`).join("");
}
$("#teamPick").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  team = Number(b.dataset.t); renderTeams(nTeams);
};
async function checkPin() {
  const p = $("#pinIn").value.trim();
  if (!/^\d{6}$/.test(p)) { setNimRequired(true, false); return renderTeams(0); }
  try { const s = await db.get(`games/${p}/state`); renderTeams(s && !s.teamList && s.teams); setNimRequired(s ? s.nim : true, !!s); } catch { renderTeams(0); }
}
$("#pinIn").oninput = checkPin;
checkPin();

/* ---------- Masuk ---------- */
$("#btnJoin").onclick = async () => {
  const p = $("#pinIn").value.trim();
  const nama = $("#nameIn").value.trim().replace(/\s+/g, " "), nim = $("#nimIn").value.trim().replace(/\s+/g, "");
  if (!/^\d{6}$/.test(p)) return ($("#joinMsg").textContent = "PIN harus 6 angka.");
  if (nama.length < 3) return ($("#joinMsg").textContent = "Nama belum diisi (minimal 3 huruf).");
  $("#btnJoin").disabled = true; $("#joinMsg").textContent = "Menghubungkan...";
  try {
    if (!(await db.get(`games/${p}/host`))) throw new Error("PIN tidak ditemukan.");
    const s = await db.get(`games/${p}/state`);
    renderTeams(s && !s.teamList && s.teams); setNimRequired(s ? s.nim : true);
    if (/\d/.test(nama)) throw new Error(needNim ? "Nama tidak boleh berisi angka. Tulis NIM di kolom NIM." : "Nama tidak boleh berisi angka.");
    if (needNim && !/^\d+$/.test(nim)) throw new Error("NIM hanya boleh berisi angka (tanpa huruf, spasi, atau tanda baca).");
    if (needNim && !/^\d{8,15}$/.test(nim)) throw new Error("NIM harus lengkap: 8-15 angka.");
    if (nTeams && !team) throw new Error("Pilih nomor kelompok Anda.");
    const existing = await db.get(`games/${p}/players/${uid}`);
    if (needNim && (!existing || (s && s.phase === "lobby"))) {
      // satu NIM hanya untuk satu perangkat per sesi
      const owner = await db.get(`games/${p}/nims/${nim}`);
      if (owner && owner !== uid) throw new Error(`NIM ${nim} sudah dipakai peserta lain di sesi ini. Bila itu Anda dari perangkat lain, minta dosen mengeluarkan entri lama di lobi.`);
      try { await db.set(`games/${p}/nims/${nim}`, uid); }
      catch { throw new Error(`NIM ${nim} sudah dipakai peserta lain di sesi ini.`); }
      if (myNim && myNim !== nim && pin === p) { try { await db.set(`games/${p}/nims/${myNim}`, null); } catch {} }
      myNim = nim;
    }
    const rec = { name: needNim ? `${nama} / ${nim}` : nama, at: TS, ...(nTeams ? { team } : {}) };
    if (!existing || (s && s.phase === "lobby")) await db.set(`games/${p}/players/${uid}`, rec);
    localStorage.setItem("kuislive_nama", nama); if (needNim) localStorage.setItem("kuislive_nim", nim);
    $("#joinMsg").textContent = ""; editing = false;
    if (pin === p) render(); else start(p);
  } catch (e) { $("#joinMsg").textContent = e.code === "PERMISSION_DENIED" ? "Kuis sudah dimulai; data tidak bisa diubah." : e.message; }
  $("#btnJoin").disabled = false;
};

function start(p) {
  pin = p; G = `games/${p}`;
  $("#status").textContent = "PIN " + p;
  unsubs.forEach((u) => u()); unsubs = [];
  unsubs.push(db.on(`${G}/players/${uid}`, (v) => {
    const had = me; me = v; renderMe();
    if (had && !v && !leaving && state && state.phase === "lobby") { // dikeluarkan dosen
      unsubs.forEach((u) => u()); unsubs = []; pin = ""; myNim = ""; state = null;
      $("#status").textContent = ""; $("#joinMsg").textContent = "Anda dikeluarkan dari sesi oleh dosen. Periksa data lalu masuk lagi bila perlu.";
      checkPin(); show("p-join");
    }
  }));
  unsubs.push(db.on(`${G}/scores/${uid}`, (v) => { myScore = v; render(); renderMe(); }));
  unsubs.push(db.on(`${G}/state`, (v) => { state = v; render(); renderMe(); }));
}

// daftar kelompok dosen: nomor kelompok dari scores/{uid}/team (ditulis dosen); tanpa daftar: pilihan sendiri
const myTeam = () => (state && state.teamList ? (myScore && myScore.team && myScore.team.k) || 0 : (me && me.team) || 0);
const rulesOpt = () => ({ live: true, teams: state.teams, teamScore: state.teamScore, teamList: !!state.teamList, myTeam: myTeam() });
function renderMe() {
  $("#me").textContent = me ? me.name : "";
  const k = myTeam();
  $("#myData").innerHTML = me ? `${esc(me.name)}${k ? `<br><b>Kelompok ${k}</b>` : state && state.teamList ? `<br><span class="muted">Kelompok mengikuti daftar dosen</span>` : ""}` +
    (myScore && myScore.nimWarn && state && state.phase === "lobby" ? `<br><span class="warnchip">⚠ NIM Anda tidak ada di daftar peserta mata kuliah ini. Periksa lagi, mungkin salah ketik; perbaiki lewat Ubah data sebelum kuis dimulai.</span>` : "") : "";
  if (state && state.kinds) $("#rulesBody").innerHTML = rulesHtml(state.kinds, rulesOpt());
}

/* ---------- Ubah data / keluar (hanya di lobi) ---------- */
$("#btnEdit").onclick = () => {
  if (!state || state.phase !== "lobby") return;
  if (me && me.team) team = me.team;
  renderTeams(!state.teamList && state.teams); setNimRequired(state.nim); editing = true;
  $("#joinMsg").textContent = "Perbaiki data, lalu tekan Masuk.";
  show("p-join");
};
$("#btnLeave").onclick = async () => {
  if (!state || state.phase !== "lobby") return;
  leaving = true;
  try { await db.set(`${G}/players/${uid}`, null); if (myNim) await db.set(`${G}/nims/${myNim}`, null); } catch { leaving = false; return; }
  myNim = "";
  unsubs.forEach((u) => u()); unsubs = [];
  me = null; state = null; team = 0; pin = ""; editing = false; leaving = false; renderMe();
  $("#status").textContent = ""; $("#joinMsg").textContent = "Anda sudah keluar. Masukkan PIN untuk masuk lagi.";
  checkPin(); show("p-join");
};

function render() {
  const s = state; clearInterval(tick);
  if (!pin) return;
  if (!s) { $("#waitMsg").textContent = "Sesi sudah ditutup."; $("#lobbyActs").classList.add("hidden"); return show("p-wait"); }
  $("#lobbyActs").classList.toggle("hidden", s.phase !== "lobby");
  $("#rulesBox").classList.toggle("hidden", !(s.phase === "lobby" && s.kinds));
  if (s.kinds) $("#rulesBody").innerHTML = rulesHtml(s.kinds, rulesOpt());
  if (s.phase === "lobby") {
    if (editing) return; // sedang mengubah data
    $("#waitMsg").textContent = "Anda sudah masuk. Tunggu dosen memulai. Periksa data Anda:"; return show("p-wait");
  }
  editing = false;
  if (s.phase === "question") {
    if (!me) { $("#waitMsg").textContent = "Kuis sudah dimulai tanpa Anda."; return show("p-wait"); }
    if (answeredKey === s.qKey) return show("p-sent");
    $("#pNum").textContent = `Soal ${s.idx + 1}/${s.total}`;
    const box = $("#pBtns");
    if (box.dataset.k !== s.qKey) {
      box.dataset.k = s.qKey;
      const opts = s.options ? Object.values(s.options) : null;
      $("#pText").textContent = s.text || "";
      $("#pText").classList.toggle("hidden", !s.text);
      box.className = "pbtns n" + s.nOpt + (opts ? " withtext" : "");
      box.innerHTML = (s.tfr ? `<button class="pbtn tfb tb0" data-t="0"><span>BENAR</span></button><button class="pbtn tfb tb1" data-t="1"><span>SALAH</span></button><div class="tfrlab">Alasan:</div>` : "") +
        Object.values(s.labels || {}).map((l, i) => `<button class="pbtn c${i}" data-i="${i}"><span>${SHAPES[i]} ${esc(l)}</span>${opts ? `<span class="otext">${esc(opts[i])}</span>` : ""}</button>`).join("");
      if (s.tfr) box.classList.add("tfr");
      // lebih dari satu jawaban: tombol menjadi pilihan (toggle), dikirim sebagai bitmask lewat tombol Kirim
      $("#pMulti").classList.toggle("hidden", !s.multi && !s.tfr);
      $("#pMulti").textContent = s.tfr ? "Pilih BENAR atau SALAH, lalu pilih alasannya, kemudian tekan Kirim. Bila alasan salah, jawaban gugur."
        : "Jawaban bisa lebih dari satu. Pilih semua yang benar, lalu tekan Kirim. Pilihan salah mengurangi nilai.";
      $("#pSend").classList.toggle("hidden", !s.multi && !s.tfr); $("#pSend").disabled = true;
      // B/S + alasan: satu pilihan di tiap kelompok (B/S, alasan); kode = B/S × 4 + alasan
      const pickOne = (b, sel) => { box.querySelectorAll(sel).forEach((x) => x.classList.toggle("picked", x === b)); };
      const tfrCode = () => { const t = box.querySelector(".tfb.picked"), r = box.querySelector("[data-i].picked"); return t && r ? Number(t.dataset.t) * 4 + Number(r.dataset.i) : -1; };
      box.querySelectorAll("button").forEach((b) => (b.onclick = s.tfr
        ? () => { pickOne(b, b.dataset.t != null ? ".tfb" : "[data-i]"); $("#pSend").disabled = tfrCode() < 0; }
        : s.multi
        ? () => { b.classList.toggle("picked"); const m = pickedMask(); $("#pSend").disabled = !m; }
        : () => answer(s.qKey, Number(b.dataset.i))));
      $("#pSend").onclick = () => { if (s.tfr) { const c = tfrCode(); if (c >= 0) answer(s.qKey, c); } else { const m = pickedMask(); if (m) answer(s.qKey, m); } };
    }
    const upd = () => {
      const left = Math.max(0, s.startAt + s.limitMs - (Date.now() + db.serverOffset()));
      $("#pCount").textContent = Math.ceil(left / 1000);
      if (left <= 0) { clearInterval(tick); box.querySelectorAll("button").forEach((b) => (b.disabled = true)); $("#pSend").disabled = true; }
    };
    upd(); tick = setInterval(upd, 100);
    return show("p-q");
  }
  const t = myScore && myScore.team;
  const teamLine = t ? `Kelompok ${t.k}: ${t.score} poin · peringkat ${t.rank} dari ${t.of}` : "";
  if (s.phase === "reveal" || s.phase === "race") {
    const l = myScore && myScore.last;
    if (!l || !l.answered) { $("#resHead").innerHTML = `<span class="badc">Tidak menjawab</span>`; $("#resPts").textContent = "+0"; }
    else if (l.ok) { $("#resHead").innerHTML = `<span class="okc">Benar!</span>`; $("#resPts").textContent = `+${l.pts}`; }
    else if (l.part) { $("#resHead").innerHTML = `<span class="okc">Sebagian benar</span>`; $("#resPts").textContent = `+${l.pts}`; }
    else { $("#resHead").innerHTML = `<span class="badc">${l.why === "alasan" ? "B/S tepat, alasan salah: gugur" : "Salah"}</span>`; $("#resPts").textContent = "+0"; }
    $("#resRank").textContent = myScore ? `Skor ${myScore.score} · peringkat ${myScore.rank} dari ${myScore.of}` : "";
    $("#resTeam").textContent = t ? `${teamLine}${t.allOk === false ? " · ada anggota yang salah" : ""}` : "";
    return show("p-res");
  }
  if (s.phase === "end") {
    $("#endRank").textContent = t ? `Kelompok #${t.rank}` : myScore ? `#${myScore.rank}` : "-";
    $("#endScore").textContent = myScore ? `${myScore.score} poin pribadi · ${String(Math.round(myScore.correct * 100) / 100).replace(".", ",")}/${s.total} benar` : "";
    $("#endTeam").textContent = teamLine;
    return show("p-end");
  }
}

const pickedMask = () => [...document.querySelectorAll("#pBtns .picked[data-i]")].reduce((m, b) => m | (1 << Number(b.dataset.i)), 0);
async function answer(qKey, i) {
  if (answeredKey === qKey) return;
  answeredKey = qKey; show("p-sent");
  try { await db.set(`${G}/answers/${qKey}/${uid}`, { c: i, at: TS }); }
  catch (e) { answeredKey = null; $("#status").textContent = "Gagal kirim (waktu habis?)"; render(); }
}
