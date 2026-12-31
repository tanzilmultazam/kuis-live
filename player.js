import { connect, mode, TS } from "./db.js?v=11";
import { $, esc, show, SHAPES, rulesHtml, fmtNum, maskLetters } from "./common.js?v=25";
import { tx, tfWord } from "./i18n.js?v=7";

const db = await connect();
if (mode === "demo") $("#demoBanner").classList.remove("hidden");
const uid = db.uid();
const params = new URLSearchParams(location.search);
if (params.get("pin")) $("#pinIn").value = params.get("pin");
$("#nameIn").value = localStorage.getItem("kuislive_nama") || "";
$("#nimIn").value = localStorage.getItem("kuislive_nim") || "";

let pin = "", G = "", state = null, myScore = null, answeredKey = null, tick = null;
let sentOk = true, askKey = "";
let me = null, team = 0, nTeams = 0, unsubs = [], editing = false, needNim = true, myNim = "", leaving = false;
// known = false: PIN belum dikenali, kolom NIM disembunyikan dulu agar sesi tanpa NIM tidak sempat menampilkannya
function setNimRequired(req, known = true) {
  needNim = req !== false;
  const show = known && needNim;
  $("#nimBox").classList.toggle("hidden", !show);
  $("#idHint").innerHTML = !known ? tx("Masukkan PIN dari layar dosen.") : needNim ? tx("Tulis <b>nama lengkap</b> dan <b>NIM lengkap</b> sesuai KRS. Data ini dipakai untuk nilai.") : tx("Tulis <b>nama lengkap</b> Anda.");
  $("#privNim").textContent = known && !needNim ? tx("nama") : tx("nama dan NIM");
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
  if (!/^\d{6}$/.test(p)) return ($("#joinMsg").textContent = tx("PIN harus 6 angka."));
  if (nama.length < 3) return ($("#joinMsg").textContent = tx("Nama belum diisi (minimal 3 huruf)."));
  $("#btnJoin").disabled = true; $("#joinMsg").textContent = tx("Menghubungkan...");
  try {
    if (!(await db.get(`games/${p}/host`))) throw new Error(tx("PIN tidak ditemukan."));
    const s = await db.get(`games/${p}/state`);
    renderTeams(s && !s.teamList && s.teams); setNimRequired(s ? s.nim : true);
    if (/\d/.test(nama)) throw new Error(needNim ? tx("Nama tidak boleh berisi angka. Tulis NIM di kolom NIM.") : tx("Nama tidak boleh berisi angka."));
    if (needNim && !/^\d+$/.test(nim)) throw new Error(tx("NIM hanya boleh berisi angka (tanpa huruf, spasi, atau tanda baca)."));
    if (needNim && !/^\d{8,15}$/.test(nim)) throw new Error(tx("NIM harus lengkap: 8-15 angka."));
    if (nTeams && !team) throw new Error(tx("Pilih nomor kelompok Anda."));
    const existing = await db.get(`games/${p}/players/${uid}`);
    if (needNim && (!existing || (s && s.phase === "lobby"))) {
      // satu NIM hanya untuk satu perangkat per sesi
      const owner = await db.get(`games/${p}/nims/${nim}`);
      if (owner && owner !== uid) throw new Error(tx`NIM ${nim} sudah dipakai peserta lain di sesi ini. Bila itu Anda dari perangkat lain, minta dosen mengeluarkan entri lama di lobi.`);
      try { await db.set(`games/${p}/nims/${nim}`, uid); }
      catch { throw new Error(tx`NIM ${nim} sudah dipakai peserta lain di sesi ini.`); }
      if (myNim && myNim !== nim && pin === p) { try { await db.set(`games/${p}/nims/${myNim}`, null); } catch {} }
      myNim = nim;
    }
    const rec = { name: needNim ? `${nama} / ${nim}` : nama, at: TS, ...(nTeams ? { team } : {}) };
    if (!existing || (s && s.phase === "lobby")) await db.set(`games/${p}/players/${uid}`, rec);
    localStorage.setItem("kuislive_nama", nama); if (needNim) localStorage.setItem("kuislive_nim", nim);
    $("#joinMsg").textContent = ""; editing = false;
    if (pin === p) render(); else start(p);
  } catch (e) { $("#joinMsg").textContent = e.code === "PERMISSION_DENIED" ? tx("Kuis sudah dimulai; data tidak bisa diubah.") : e.message; }
  $("#btnJoin").disabled = false;
};

function start(p) {
  pin = p; G = `games/${p}`; answeredKey = null; askKey = ""; $("#pBtns").dataset.k = "";
  $("#status").textContent = "PIN " + p;
  unsubs.forEach((u) => u()); unsubs = [];
  unsubs.push(db.on(`${G}/players/${uid}`, (v) => {
    const had = me; me = v; renderMe();
    if (had && !v && !leaving && state && state.phase === "lobby") { // dikeluarkan dosen
      unsubs.forEach((u) => u()); unsubs = []; pin = ""; myNim = ""; state = null;
      $("#status").textContent = ""; $("#joinMsg").textContent = tx("Anda dikeluarkan dari sesi oleh dosen. Periksa data lalu masuk lagi bila perlu.");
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
  $("#myData").innerHTML = me ? `${esc(me.name)}${k ? tx`<br><b>Kelompok ${k}</b>` : state && state.teamList ? tx`<br><span class="muted">Kelompok mengikuti daftar dosen</span>` : ""}` +
    (myScore && myScore.nimWarn && state && state.phase === "lobby" ? tx`<br><span class="warnchip">⚠ NIM Anda tidak ada di daftar peserta mata kuliah ini. Periksa lagi, mungkin salah ketik; perbaiki lewat Ubah data sebelum kuis dimulai.</span>` : "") : "";
  if (state && state.kinds) $("#rulesBody").innerHTML = rulesHtml(state.kinds, rulesOpt());
}

/* ---------- Ubah data / keluar (hanya di lobi) ---------- */
$("#btnEdit").onclick = () => {
  if (!state || state.phase !== "lobby") return;
  if (me && me.team) team = me.team;
  renderTeams(!state.teamList && state.teams); setNimRequired(state.nim); editing = true;
  $("#joinMsg").textContent = tx("Perbaiki data, lalu tekan Masuk.");
  show("p-join");
};
$("#btnLeave").onclick = async () => {
  if (!state || state.phase !== "lobby") return;
  leaving = true;
  try { await db.set(`${G}/players/${uid}`, null); if (myNim) await db.set(`${G}/nims/${myNim}`, null); } catch { leaving = false; return; }
  myNim = "";
  unsubs.forEach((u) => u()); unsubs = [];
  me = null; state = null; team = 0; pin = ""; editing = false; leaving = false; renderMe();
  $("#status").textContent = ""; $("#joinMsg").textContent = tx("Anda sudah keluar. Masukkan PIN untuk masuk lagi.");
  checkPin(); show("p-join");
};

function render() {
  const s = state; clearInterval(tick);
  if (!pin) return;
  if (!s) { $("#waitMsg").textContent = tx("Sesi sudah ditutup."); $("#lobbyActs").classList.add("hidden"); return show("p-wait"); }
  $("#lobbyActs").classList.toggle("hidden", s.phase !== "lobby");
  $("#rulesBox").classList.toggle("hidden", !(s.phase === "lobby" && s.kinds));
  if (s.kinds) $("#rulesBody").innerHTML = rulesHtml(s.kinds, rulesOpt());
  if (s.phase === "lobby") {
    if (editing) return; // sedang mengubah data
    $("#waitMsg").textContent = tx("Anda sudah masuk. Tunggu dosen memulai. Periksa data Anda:"); return show("p-wait");
  }
  editing = false;
  if (s.phase === "question") {
    if (!me) { $("#waitMsg").textContent = tx("Kuis sudah dimulai tanpa Anda."); return show("p-wait"); }
    if (answeredKey === s.qKey) { paintSent(); return show("p-sent"); }
    checkAnswered(s);
    $("#pNum").textContent = tx`Soal ${s.idx + 1}/${s.total}`;
    const box = $("#pBtns");
    if (box.dataset.k.split("/")[0] !== s.qKey) $("#status").textContent = "PIN " + pin;
    if (s.tfr) watchTf(s.qKey);
    const step1 = s.tfr && s.step === 1, view = s.qKey + (s.tfr ? "/" + s.step : "");
    if (box.dataset.k !== view) {
      box.dataset.k = view;
      const opts = s.options ? Object.values(s.options) : null;
      $("#pText").textContent = s.text || "";
      $("#pText").classList.toggle("hidden", !s.text);
      box.className = "pbtns n" + s.nOpt + (opts ? " withtext" : "");
      // B/S + alasan: langkah 1 hanya BENAR/SALAH (terkunci begitu diklik), langkah 2 hanya alasan
      const tfPick = s.tfr ? tfVal : null, noTf = s.tfr && !step1 && tfPick === undefined, tfDone = step1 && tfPick != null;
      if (step1) box.className = "pbtns n2";
      box.innerHTML = step1 ? ["BENAR", "SALAH"].map((w, t) => `<button class="pbtn tfb tb${t}${tfPick === t ? " picked" : ""}" data-t="${t}"><span>${tfWord(w)}</span></button>`).join("")
        : Object.values(s.labels || {}).map((l, i) => `<button class="pbtn c${i}" data-i="${i}"><span>${SHAPES[i]} ${esc(tfWord(l))}</span>${opts ? `<span class="otext">${esc(opts[i])}</span>` : ""}</button>`).join("");
      // langkah 2: pilihan BENAR/SALAH yang terkunci tetap terlihat di atas tombol alasan
      $("#pTf").classList.toggle("hidden", !(s.tfr && !step1 && tfPick != null));
      $("#pTf").innerHTML = s.tfr && !step1 && tfPick != null ? tfChips(tfPick) : "";
      // lebih dari satu jawaban: tombol menjadi pilihan (toggle); tiap perubahan langsung disimpan sebagai bitmask (tanpa tombol Kirim)
      $("#pMulti").classList.toggle("hidden", !s.multi && !s.tfr);
      $("#pMulti").textContent = tfDone ? tx`Anda memilih ${tfWord(["BENAR", "SALAH"][tfPick])} (terkunci). Tunggu, pilihan alasan segera muncul.`
        : step1 ? tx("Langkah 1 dari 2: pilih BENAR atau SALAH. Pilihan langsung terkunci saat diklik.")
        : noTf ? ""
        : s.tfr ? tx`Langkah 2 dari 2: Anda memilih ${tfWord(["BENAR", "SALAH"][tfPick])}. Pilih alasannya; jawaban langsung terkunci.`
        : tx("Jawaban bisa lebih dari satu. Pilih semua yang benar; bisa diubah dan terkunci sendiri saat waktu habis. Pilihan salah mengurangi nilai.");
      $("#pSaved").classList.toggle("hidden", !s.multi);
      box.querySelectorAll("button").forEach((b) => { b.disabled = noTf || tfDone; });
      box.querySelectorAll("button").forEach((b) => (b.onclick = step1
        ? () => { // sorot dulu: Firebase memanggil watchTf seketika saat set(), dan itu menggambar ulang tombol
          box.querySelectorAll("button").forEach((x) => { x.classList.toggle("picked", x === b); x.disabled = true; });
          db.set(`${G}/tf/${s.qKey}/${uid}`, Number(b.dataset.t)).catch(() => { $("#status").textContent = tx("Gagal kirim (waktu habis?)"); if (box.dataset.k === view) { box.dataset.k = ""; render(); } });
        }
        : s.tfr
        ? () => answer(s.qKey, tfPick * 4 + Number(b.dataset.i)) // kode = B/S × 4 + alasan
        : s.multi
        ? () => { b.classList.toggle("picked"); saveMulti(s.qKey, pickedMask()); }
        : () => answer(s.qKey, Number(b.dataset.i))));
      if (s.multi) showMulti(s.qKey);
    }
    // langkah 1 terlewat: rules menolak jawaban apa pun, jadi jelaskan alih-alih menampilkan tombol yang tidak bisa diklik
    if (s.tfr && !step1 && tfVal === null) return show("p-miss");
    $("#pOver").classList.add("hidden");
    const upd = () => {
      const left = Math.max(0, s.startAt + (step1 ? s.tfMs : s.limitMs) - (Date.now() + db.serverOffset()));
      $("#pCount").textContent = Math.ceil(left / 1000);
      if (left <= 0) { clearInterval(tick); box.querySelectorAll("button").forEach((b) => (b.disabled = true)); $("#pOver").classList.toggle("hidden", !!s.multi || (step1 && tfVal != null)); if (s.multi) { multi.over = true; paintMulti(); } }
    };
    upd(); tick = setInterval(upd, 100);
    return show("p-q");
  }
  const t = myScore && myScore.team;
  const teamLine = t ? tx`Kelompok ${t.k}: ${t.score} poin · peringkat ${t.rank} dari ${t.of}` : "";
  if (s.phase === "reveal" || s.phase === "race") {
    const l = myScore && myScore.last;
    if (!l || !l.answered) { $("#resHead").innerHTML = tx`<span class="badc">Tidak menjawab</span>`; $("#resPts").textContent = "+0"; }
    else if (l.ok) { $("#resHead").innerHTML = tx`<span class="okc">Benar!</span>`; $("#resPts").textContent = `+${l.pts}`; }
    else if (l.part) { $("#resHead").innerHTML = tx`<span class="okc">Sebagian benar</span>`; $("#resPts").textContent = `+${l.pts}`; }
    else { $("#resHead").innerHTML = `<span class="badc">${l.why === "alasan" ? tx("B/S tepat, alasan salah: gugur") : tx("Salah")}</span>`; $("#resPts").textContent = "+0"; }
    $("#resRank").textContent = myScore ? tx`Skor ${myScore.score} · peringkat ${myScore.rank} dari ${myScore.of}` : "";
    $("#resTeam").textContent = t ? `${teamLine}${t.allOk === false ? tx(" · ada anggota yang salah") : ""}` : "";
    return show("p-res");
  }
  if (s.phase === "end") {
    $("#endRank").textContent = t ? tx`Kelompok #${t.rank}` : myScore ? `#${myScore.rank}` : "-";
    $("#endScore").textContent = myScore ? tx`${myScore.score} poin pribadi · ${fmtNum(myScore.correct)}/${s.total} benar` : "";
    $("#endTeam").textContent = teamLine;
    return show("p-end");
  }
}

// B/S + alasan: pilihan langkah 1 disimpan di games/{pin}/tf/{qKey}/{uid}. Rules hanya menerimanya selama step = 1,
// dan jawaban akhir harus memuat pilihan yang sama, jadi nilai di server inilah yang dipakai (undefined = belum terbaca).
let tfKey = "", tfVal, tfOff = null;
function watchTf(qKey) {
  const k = `${pin}/${qKey}`; if (tfKey === k) return;
  if (tfOff) tfOff();
  tfKey = k; tfVal = undefined; let ready = false;
  tfOff = db.on(`${G}/tf/${qKey}/${uid}`, (v) => {
    if (tfKey !== k || v === tfVal) return;
    tfVal = v;
    if (ready && state && state.phase === "question" && state.qKey === qKey) { $("#pBtns").dataset.k = ""; render(); }
  });
  ready = true;
}
const tfChips = (t) => ["BENAR", "SALAH"].map((w, i) => `<span class="tfchip tb${i}${i === t ? " on" : ""}">${i === t ? "🔒 " : ""}${tfWord(w)}</span>`).join("");

/* Lebih dari satu jawaban: setiap klik langsung ditulis ke answers/{qKey}/{uid} (rules mengizinkan penggantian selama
 soal aktif dan waktu belum habis), jadi yang terkunci saat soal ditutup adalah pilihan terakhir yang sudah sampai di server.
 Tidak ada kiriman yang harus tepat waktu di detik terakhir. at = waktu perubahan terakhir. */
let multi = { key: "" };
function showMulti(qKey) {
  const k = `${pin}/${qKey}`;
  if (multi.key !== k) {
    const m = multi = { key: k, mask: 0, saved: 0, pending: 0, touched: false, failed: false, over: false };
    db.get(`${G}/answers/${qKey}/${uid}`).then((v) => { // halaman dimuat ulang: pilihan yang tersimpan ditampilkan lagi
      if (multi !== m || m.touched || !v || !v.c) return;
      m.mask = m.saved = v.c; markMulti();
    }).catch(() => {});
  }
  markMulti();
}
function markMulti() {
  document.querySelectorAll("#pBtns [data-i]").forEach((b) => b.classList.toggle("picked", !!(multi.mask & (1 << Number(b.dataset.i)))));
  paintMulti();
}
function paintMulti() {
  const m = multi, l = maskLetters(m.saved).split("").join(", ");
  $("#pSaved").textContent = m.over ? (m.pending ? tx("Waktu habis. Memastikan pilihan terakhir tersimpan...") : l ? tx`Waktu habis. Jawaban terkunci: ${l}` : tx("Waktu habis. Tidak ada pilihan."))
    : m.pending ? tx("Menyimpan...")
    : m.failed ? (l ? tx`Perubahan terakhir gagal disimpan. Yang tersimpan: ${l}` : tx("Gagal menyimpan. Coba klik lagi."))
    : l ? tx`✔ Tersimpan: ${l}. Masih bisa diubah.` : tx("Belum ada pilihan.");
}
async function saveMulti(qKey, mask) {
  const m = multi; m.touched = true; m.mask = mask; m.pending++; paintMulti();
  try { await db.set(`${G}/answers/${qKey}/${uid}`, mask ? { c: mask, at: TS } : null); m.saved = mask; m.failed = false; }
  catch { m.failed = true; }
  m.pending--; if (multi === m) paintMulti();
}
const pickedMask = () => [...document.querySelectorAll("#pBtns .picked[data-i]")].reduce((m, b) => m | (1 << Number(b.dataset.i)), 0);
async function answer(qKey, i) {
  if (answeredKey === qKey) return;
  answeredKey = qKey; sentOk = false; paintSent(); show("p-sent");
  const path = `${G}/answers/${qKey}/${uid}`, mine = () => answeredKey === qKey;
  try { await db.set(path, { c: i, at: TS }); }
  catch {
    // kiriman ulang setelah koneksi putus bisa ditolak karena kiriman pertama sebenarnya sudah tersimpan
    const old = await db.get(path).catch(() => null);
    if (!old) { $("#status").textContent = tx("Gagal kirim (waktu habis?)"); if (mine()) { answeredKey = null; render(); } return; }
  }
  if (mine()) { sentOk = true; paintSent(); }
}
function paintSent() {
  $("#sentIco").textContent = sentOk ? "🔒" : "⏳";
  $("#sentMsg").textContent = sentOk ? tx("Jawaban terkunci. Tunggu hasil.") : tx("Mengirim jawaban... Jangan tutup halaman ini.");
}
// Halaman dimuat ulang setelah menjawab: tanpa ini tombol tampil lagi padahal server menolak jawaban kedua
function checkAnswered(s) {
  const k = `${pin}/${s.qKey}`; if (askKey === k || s.multi) return;
  askKey = k;
  db.get(`${G}/answers/${s.qKey}/${uid}`).then((v) => {
    if (v && askKey === k && !answeredKey && state && state.qKey === s.qKey) { answeredKey = s.qKey; sentOk = true; render(); }
  }).catch(() => {});
}

/* ---------- Penjaga koneksi ----------
 Koneksi HP bisa mati tanpa pemberitahuan (layar terkunci, pindah Wi-Fi/data seluler): layar berhenti di soal lama
 dan SDK Firebase baru menyadarinya setelah lama. Tiap 8 detik dikirim satu bacaan kecil; bila tidak dijawab, sambung ulang.
 Batas tunggu digandakan tiap gagal agar jaringan yang hanya lambat tidak terus diputus. */
let online = false, pinging = false, wait = 5000, netT = null;
const netBar = (on) => { clearTimeout(netT); if (!on) $("#netBar").classList.add("hidden"); else netT = setTimeout(() => $("#netBar").classList.toggle("hidden", !pin), 2000); };
db.onConn((v) => { online = v; netBar(!v); });
async function ping() {
  if (!pin || !online || pinging || document.hidden) return;
  pinging = true; let t;
  const res = await Promise.race([db.ping(`${G}/created`).then(() => "ok", () => "err"), new Promise((r) => { t = setTimeout(r, wait, "late"); })]);
  clearTimeout(t); pinging = false;
  if (res === "late") { wait = Math.min(wait * 2, 20000); if (online) db.reconnect(); }
  else if (res === "ok") wait = 5000;
}
setInterval(ping, 8000);
document.addEventListener("visibilitychange", ping);
