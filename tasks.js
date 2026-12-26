// Penugasan mandiri (dikerjakan sendiri lewat link, tanpa dosen menyalakan sesi).
// Data: tasks/{tid}/meta {title, course, mode: "latihan"|"ujian", openAt, deadline, n, total, limit, nim, reveal, toRekap, created, [graded]}
//       tasks/{tid}/qs/{i}   {text, options, tf, lim}   (tanpa kunci; HP hanya bisa membaca soal yang sudah dibuka, lihat rules)
//       rs/{i} = teks alasan soal B/S + alasan (qs tanpa options, lock: true); terbaca setelah tf/{uid}/{i} = 0|1 (sekali tulis)
//       tasks/{tid}/keys/{i} {c, expl}                  (Latihan: terbaca setelah menjawab; Ujian: hanya dosen, atau setelah deadline bila reveal)
//       subs/{uid} {name, nim, pick: {i: posisi}, code, start}, opens/{uid}/{i} = waktu server, answers/{uid}/{i} {c, at}, fin/{uid}
//       results/{uid} dan byCode/{code} = {name, nilai, correct, n} ditulis dosen saat penilaian (otomatis setelah deadline).
import { $, esc, parseQuestions, kindsOf, isMulti, keyMask, tfrCode, keyFrac, fmtNum } from "./common.js?v=23";
import { tx, isEN, LOCALE, LANGQ } from "./i18n.js?v=5";

const pad = (n) => String(n).padStart(2, "0");
const toLocal = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmt = (ms) => new Date(ms).toLocaleString(LOCALE, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Nilai satu tugas dari jawaban yang tersimpan. Hanya posisi < n yang dihitung.
export function gradeTask(task) {
  const m = task.meta, keys = task.keys || {}, out = [];
  for (const [uid, s] of Object.entries(task.subs || {})) {
    const pick = Object.entries(s.pick || {}).map(([i, pos]) => ({ i, pos: Number(pos) })).sort((a, b) => a.pos - b.pos);
    const mine = pick.filter((p) => p.pos < m.n), ans = (task.answers || {})[uid] || {};
    // lebih dari satu jawaban: nilai sebagian (lihat keyFrac di common.js)
    const nOpt = (i) => { const o = ((task.qs || {})[i] || {}).options; return o ? Object.keys(o).length : 4; };
    const correct = Math.round(mine.reduce((s, p) => s + (ans[p.i] ? keyFrac(ans[p.i].c, keys[p.i], nOpt(p.i)) : 0), 0) * 1000) / 1000;
    out.push({ uid, code: s.code, name: s.name, nim: s.nim, correct, n: m.n, nilai: Math.round(correct / m.n * 100),
      answered: mine.filter((p) => ans[p.i]).length, extra: pick.length > m.n, fin: !!(task.fin || {})[uid] });
  }
  return out.sort((a, b) => b.nilai - a.nilai || a.name.localeCompare(b.name, "id"));
}

// CSV hasil tugas: ringkasan per mahasiswa + nilai dan waktu per soal (nomor soal asli di bank; kosong = tidak kebagian soal itu)
export function taskCsv(task, roster) {
  const m = task.meta, keys = task.keys || {}, g = gradeTask(task), N = m.total || Object.keys(task.qs || {}).length;
  const nOpt = (i) => { const o = ((task.qs || {})[i] || {}).options; return o ? Object.keys(o).length : 4; };
  const num = (v) => String(Math.round(v * 1000) / 1000).replace(".", ",");
  const t = (ms) => ms ? new Date(ms).toLocaleString(LOCALE) : "";
  const head = ["No", tx("Nama"), tx("NIM"), tx("Dijawab"), tx("Benar"), tx("Nilai"), tx("Selesai"), tx("Mulai"), ...Array.from({ length: N }, (_, i) => `S${i + 1}`), ...Array.from({ length: N }, (_, i) => `W${i + 1}`), tx("Catatan")];
  const rows = g.map((r, k) => {
    const s = task.subs[r.uid] || {}, ans = (task.answers || {})[r.uid] || {}, op = (task.opens || {})[r.uid] || {};
    const mine = new Set(Object.entries(s.pick || {}).filter(([, p]) => Number(p) < m.n).map(([i]) => i));
    const S = Array.from({ length: N }, (_, i) => !mine.has(String(i)) ? "" : ans[i] ? num(keyFrac(ans[i].c, keys[i], nOpt(i))) : "0");
    const W = Array.from({ length: N }, (_, i) => mine.has(String(i)) && ans[i] && op[i] ? num((ans[i].at - op[i]) / 1000) : "");
    const note = [r.extra ? tx("membuka soal lebih dari jatah") : "", roster && r.nim && !roster[r.nim] ? tx("NIM tidak terdaftar") : ""].filter(Boolean).join("; ");
    return [k + 1, r.name, r.nim || "", `${r.answered}/${r.n}`, num(r.correct), r.nilai, r.fin ? tx("ya") : "", t(s.start), ...S, ...W, note];
  });
  if (roster) { const done = new Set(g.map((r) => r.nim)); for (const [nim, nm] of Object.entries(roster)) if (!done.has(nim)) rows.push([rows.length + 1, nm, nim, "", "", "", "", "", ...Array(2 * N).fill(""), tx("belum mengerjakan")]); }
  return [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
}

export function initTasks(db, TS, api) {
  let data = {}, unsub = null, formFor = null;
  const link = (tid) => `${location.href.replace(/host\.html.*$/, "").split("?")[0]}tugas.html?t=${tid}${api.demo ? "&demo=1" : ""}${LANGQ}`;
  const now = () => Date.now() + db.serverOffset();

  function render() {
    const rows = Object.entries(data).filter(([, t]) => t && t.meta).sort((a, b) => b[1].meta.created - a[1].meta.created);
    $("#tkEmpty").classList.toggle("hidden", !!rows.length);
    $("#tkList").innerHTML = rows.length ? tx`<tr><th>Tugas</th><th>Mode</th><th>Dibuka – deadline</th><th>Mengerjakan</th><th>Selesai</th><th>Status</th><th></th></tr>` +
      rows.map(([tid, t]) => {
        const m = t.meta, nSub = Object.keys(t.subs || {}).length, nFin = Object.keys(t.fin || {}).length;
        const st = m.graded ? tx("Dinilai") : now() > m.deadline ? tx("Ditutup, menunggu nilai") : now() < m.openAt ? tx("Belum dibuka") : tx("Dibuka");
        return tx`<tr><td>${esc(m.title)}<br><span class="muted">${esc(m.course || "")} · ${m.n} dari ${m.total} soal</span></td><td>${m.mode === "ujian" ? tx("Ujian") : tx("Latihan")}</td>
          <td>${fmt(m.openAt)}<br>${fmt(m.deadline)}</td><td>${nSub}</td><td>${nFin}</td><td>${st}</td>
          <td style="text-align:right;white-space:nowrap"><button class="btn small" data-tk="copy" data-id="${tid}">Salin link</button>
          ${now() > m.deadline ? `<button class="btn ghost small" data-tk="grade" data-id="${tid}">${m.graded ? tx("Nilai ulang") : tx("Nilai")}</button>` : ""}
          <button class="btn ghost small" data-tk="res" data-id="${tid}">Hasil</button>
          <button class="btn ghost small" data-tk="del" data-id="${tid}">Hapus</button></td></tr>`;
      }).join("") : "";
    if (resTid && !document.activeElement?.closest("#tkRes")) renderRes();
    syncAllow(rows);
    // penilaian otomatis: tugas yang sudah lewat deadline dan belum dinilai
    for (const [tid, t] of rows) if (!t.meta.graded && now() > t.meta.deadline && !grading.has(tid)) grade(tid);
  }
  // Daftar NIM terdaftar disalin ke tasks/{tid}/allow/{nim} (terbaca per NIM saja) agar HP bisa memperingatkan
  // atau menolak NIM yang salah ketik / tidak terdaftar. Disinkronkan untuk tugas yang belum lewat deadline,
  // saat tugas atau daftar peserta berubah. Selama daftar belum termuat jangan menulis: allow akan terhapus dan semua NIM ditolak.
  const allowSig = {};
  function syncAllow(rows) {
    if (api.rosterReady && !api.rosterReady()) return;
    for (const [tid, t] of rows) {
      const m = t.meta; if (!m || now() > m.deadline || !api.roster) continue;
      const ro = api.roster(m.course), want = ro ? Object.keys(ro).sort() : [], have = Object.keys(t.allow || {}).sort();
      const sig = want.join(",");
      if (sig === have.join(",") || allowSig[tid] === sig) continue;
      allowSig[tid] = sig;
      db.update(`tasks/${tid}`, { allow: want.length ? Object.fromEntries(want.map((n) => [n, true])) : null, "meta/listed": want.length ? true : null }).catch(() => { delete allowSig[tid]; });
    }
  }
  const grading = new Set();
  async function grade(tid) {
    grading.add(tid);
    try {
      const t = (await db.get(`tasks/${tid}`)) || data[tid]; if (!t || !t.meta) return;
      const g = gradeTask(t), upd = {};
      for (const r of g) {
        const res = { name: r.name + (r.nim ? " / " + r.nim : ""), nilai: r.nilai, correct: r.correct, n: r.n };
        upd[`results/${r.uid}`] = res; if (r.code) upd[`byCode/${r.code}`] = res;
      }
      upd["meta/graded"] = TS;
      await db.update(`tasks/${tid}`, upd);
      if (t.meta.toRekap && g.length) {
        // nilai ulang (mis. setelah deadline diperpanjang) memperbarui rekap yang sama; pemetaan SIAKAD tetap
        const rid = t.meta.rekapId || newId();
        const oldRows = Object.values((t.meta.rekapId && (await db.get(`rekap/${rid}/rows`))) || {}), keyOf = {};
        oldRows.forEach((r) => { if (r && r.key && r.nim) keyOf[r.nim] = r.key; }); // gabungan baris yang dibuat dosen tetap dipertahankan
        await db.update(`rekap/${rid}`, { course: t.meta.course || "Tanpa mata kuliah", title: `${t.meta.mode === "ujian" ? tx("Ujian") : tx("Latihan")}: ${t.meta.title}`,
          date: ymd(t.meta.deadline), nQ: t.meta.n, saved: TS,
          rows: g.map((r) => ({ name: r.name + (r.nim ? " / " + r.nim : ""), nim: r.nim || "", score: Math.round(r.correct * 1000), correct: r.correct, nilai: r.nilai, ...(keyOf[r.nim] ? { key: keyOf[r.nim] } : {}) })) });
        if (!t.meta.rekapId) await db.set(`tasks/${tid}/meta/rekapId`, rid);
      }
    } catch (err) { $("#tkMsg").textContent = tx("Gagal menilai: ") + (err.code || err.message); }
    finally { grading.delete(tid); }
  }

  $("#tkList").onclick = async (e) => {
    const b = e.target.closest("[data-tk]"); if (!b) return;
    const tid = b.dataset.id, t = data[tid]; if (!t) return;
    if (b.dataset.tk === "copy") {
      try { await navigator.clipboard.writeText(link(tid)); $("#tkMsg").textContent = tx("Link disalin: ") + link(tid); }
      catch { $("#tkMsg").textContent = tx("Link: ") + link(tid); }
    }
    if (b.dataset.tk === "grade") { await grade(tid); $("#tkMsg").textContent = tx`"${t.meta.title}" dinilai.`; }
    if (b.dataset.tk === "del" && confirm(tx`Hapus tugas "${t.meta.title}" beserta semua jawaban mahasiswa? Rekap nilai yang sudah tersimpan tidak ikut terhapus.`)) await db.set(`tasks/${tid}`, null);
    if (b.dataset.tk === "res") { resTid = tid; renderRes(); $("#tkRes").scrollIntoView({ behavior: "smooth", block: "start" }); }
  };

  // Hasil satu tugas + alat dosen: ubah deadline, lepas NIM (bila NIM diklaim orang lain atau mahasiswa perlu mengulang)
  let resTid = null;
  function renderRes() {
    const t = data[resTid];
    if (!t || !t.meta) { $("#tkRes").innerHTML = ""; resTid = null; return; }
    const g = gradeTask(t), keysOk = !!t.keys;
    const roster = api.roster ? api.roster(t.meta.course) : null;
    const nimWarn = (nim) => roster && nim && !roster[nim] ? tx(' <span class="warnchip" title="NIM tidak ada di daftar peserta mata kuliah">⚠ tidak terdaftar</span>') : "";
    $("#tkRes").innerHTML = tx`<h3>${esc(t.meta.title)}</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <label>Deadline <input type="datetime-local" id="tkNewDl" value="${toLocal(t.meta.deadline)}"></label>
        <button class="btn ghost small" id="tkSaveDl">Simpan deadline</button>
        <span class="muted">|</span>
        <label>NIM <input id="tkRelNim" inputmode="numeric" placeholder="NIM" style="width:150px"></label>
        <button class="btn ghost small" id="tkRelease" title="Hapus klaim NIM dan pengerjaannya agar mahasiswa bisa mulai lagi">Lepas NIM / ulang pengerjaan</button>
        <span class="muted">|</span>
        <button class="btn small" id="tkCsv" title="Nilai per mahasiswa, nilai dan waktu per soal, serta peserta yang belum mengerjakan">Unduh hasil (CSV)</button>
        <span class="muted">|</span>
        ${t.meta.toRekap ? tx`<span class="muted">Masuk rekap ${esc(t.meta.course || tx("Tanpa mata kuliah"))}: ya${t.meta.rekapId ? "" : tx(" (setelah dinilai)")}</span>`
          : tx`<button class="btn ghost small" id="tkToRk" title="Masukkan nilai tugas ini ke rekap mata kuliah, juga bila lupa dicentang saat membuat tugas">Masukkan ke rekap ${esc(t.meta.course || "")}</button>`}
      </div>
      <p class="muted" id="tkResMsg"></p>` +
      (g.length ? tx`<table><tr><th>Nama</th><th>NIM</th><th>Dijawab</th><th>Benar</th><th>Nilai</th><th>Selesai</th></tr>` +
        g.map((r) => `<tr><td>${esc(r.name)}${r.extra ? tx(' <span class="warnchip" title="Membuka soal lebih dari jatah (mungkin mengakali aplikasi)">⚠</span>') : ""}</td><td>${esc(r.nim || "-")}${nimWarn(r.nim)}</td><td>${r.answered}/${r.n}</td><td>${keysOk ? fmtNum(r.correct) : ""}</td><td><b>${keysOk ? r.nilai : ""}</b></td><td>${r.fin ? "✔" : ""}</td></tr>`).join("") + "</table>"
        : tx`<p class="muted">Belum ada yang mengerjakan.</p>`) +
      (roster ? (() => { const done = new Set(g.map((r) => r.nim)), miss = Object.entries(roster).filter(([n]) => !done.has(n));
        return miss.length ? tx`<details style="margin-top:8px"><summary>Belum mengerjakan: ${miss.length} dari ${Object.keys(roster).length} peserta terdaftar</summary><p>${miss.map(([n, nm]) => `${esc(nm)} (${esc(n)})`).join(", ")}</p></details>` : ""; })() : "");
    const msg = (x) => ($("#tkResMsg").textContent = x);
    $("#tkSaveDl").onclick = async () => {
      const dl = new Date($("#tkNewDl").value).getTime();
      if (!dl || dl <= t.meta.openAt) return msg(tx("Deadline harus setelah waktu dibuka."));
      const upd = { "meta/deadline": dl };
      if (dl > now() && t.meta.graded) upd["meta/graded"] = null; // dibuka lagi: nilai dihitung ulang setelah deadline baru
      try { await db.update(`tasks/${resTid}`, upd); msg(tx`Deadline diubah ke ${fmt(dl)}.` + (upd["meta/graded"] === null ? tx(" Nilai akan dihitung ulang setelah deadline baru.") : "")); }
      catch (e) { msg(tx("Gagal: ") + (e.code || e.message)); }
    };
    $("#tkCsv").onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\uFEFF" + taskCsv(t, roster)], { type: "text/csv" }));
      a.download = `${isEN ? "results-assignment" : "hasil-tugas"}-${t.meta.title.replace(/[^\w-]+/g, "_")}-${resTid}.csv`; a.click();
    };
    if ($("#tkToRk")) $("#tkToRk").onclick = async () => {
      try {
        await db.set(`tasks/${resTid}/meta/toRekap`, true);
        if (now() > t.meta.deadline) { await grade(resTid); msg(tx`Nilai dimasukkan ke rekap ${t.meta.course}.`); }
        else msg(tx`Nilai akan masuk rekap ${t.meta.course} setelah deadline.`);
      } catch (e) { msg(tx("Gagal: ") + (e.code || e.message)); }
    };
    $("#tkRelease").onclick = async () => {
      const nim = $("#tkRelNim").value.trim(); if (!/^\d{8,15}$/.test(nim)) return msg(tx("Tulis NIM 8-15 angka."));
      const owner = (t.nims || {})[nim]; if (!owner) return msg(tx`NIM ${nim} belum dipakai di tugas ini.`);
      const s = (t.subs || {})[owner], nAns = Object.keys(((t.answers || {})[owner]) || {}).length;
      const what = s ? tx`pengerjaan atas nama "${s.name}" (${nAns} soal dijawab) akan dihapus` : tx("NIM ini diklaim tanpa pengerjaan");
      if (!confirm(tx`Lepas NIM ${nim}? ${what}. Mahasiswa pemilik NIM bisa mulai lagi dari awal.`)) return;
      const upd = { [`nims/${nim}`]: null, [`subs/${owner}`]: null, [`opens/${owner}`]: null, [`tf/${owner}`]: null, [`answers/${owner}`]: null, [`fin/${owner}`]: null, [`results/${owner}`]: null };
      if (s && s.code) upd[`byCode/${s.code}`] = null;
      try { await db.update(`tasks/${resTid}`, upd); msg(tx`NIM ${nim} dilepas.`); } catch (e) { msg(tx("Gagal: ") + (e.code || e.message)); }
    };
  }

  // Formulir "Jadikan tugas" dari baris bank soal
  function openForm(id) {
    const q = api.bank()[id]; if (!q) return;
    let total; try { total = parseQuestions(q.csv).length; } catch (err) { return alert(tx("Soal tidak valid: ") + err.message); }
    formFor = id;
    $("#tkFormTitle").textContent = tx`Jadikan tugas: ${q.title} (${total} soal)`;
    $("#tkTitle").value = q.title; $("#tkCourse").value = q.course || "";
    $("#tkN").value = String(Math.min(10, total)); $("#tkN").max = String(total);
    $("#tkOpen").value = toLocal(Date.now()); $("#tkDeadline").value = toLocal(Date.now() + 7 * 864e5);
    $("#tkLimit").value = String(q.limit || 30);
    // kolom waktu per soal di file hanya dipakai bila dicentang; bawaan: semua soal memakai Waktu per soal
    const times = parseQuestions(q.csv).map((x) => x.time).filter(Boolean);
    $("#tkFileTimeBox").classList.toggle("hidden", !times.length); $("#tkFileTime").checked = false;
    $("#tkFileTimeLbl").textContent = times.length ? tx`Pakai kolom waktu dari file soal (${times.length} soal, ${Math.min(...times)}-${Math.max(...times)} detik)` : "";
    $("#tkOnly").checked = false; syncOnly();
    $("#tkErr").textContent = ""; $("#tkForm").classList.remove("hidden");
    syncMode(); $("#tkForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  const syncMode = () => {
    const uj = $("#tkMode").value === "ujian";
    $("#tkRevealBox").classList.toggle("hidden", !uj);
    $("#tkToRekap").checked = uj;
    $("#tkModeInfo").textContent = uj ? tx("Ujian: kunci tidak tampil. Nilai dihitung otomatis setelah deadline (saat layar dosen dibuka), masuk rekap, dan dilihat mahasiswa lewat link yang sama.")
      : tx("Latihan: kunci dan pembahasan tampil setelah tiap soal dijawab; nilai langsung keluar.");
  };
  $("#tkMode").onchange = syncMode;
  const syncOnly = () => {
    const c = $("#tkCourse").value.trim(), ro = api.roster ? api.roster(c) : null;
    $("#tkOnlyBox").classList.toggle("hidden", !$("#tkNim").checked);
    $("#tkOnlyInfo").textContent = ro ? tx`Daftar peserta ${c}: ${Object.keys(ro).length} mahasiswa. NIM di luar daftar ${$("#tkOnly").checked ? tx("ditolak") : tx("diberi peringatan (masih bisa lanjut)")}.`
      : tx`Belum ada daftar peserta untuk "${c || tx("(tanpa mata kuliah)")}": NIM tidak bisa dicek. Impor di tab Rekap > Daftar peserta.`;
  };
  $("#tkCourse").addEventListener("input", syncOnly); $("#tkNim").addEventListener("change", syncOnly); $("#tkOnly").addEventListener("change", syncOnly);
  $("#tkCancel").onclick = () => { $("#tkForm").classList.add("hidden"); formFor = null; };
  $("#tkCreate").onclick = async () => {
    const q = api.bank()[formFor]; if (!q) return;
    const qs = parseQuestions(q.csv), n = Math.floor(Number($("#tkN").value));
    const openAt = new Date($("#tkOpen").value).getTime(), deadline = new Date($("#tkDeadline").value).getTime();
    const limit = Number($("#tkLimit").value), fileTime = $("#tkFileTime").checked;
    const err = !$("#tkTitle").value.trim() ? tx("Isi judul.") : !(n >= 1 && n <= qs.length) ? tx`Jumlah soal 1-${qs.length}.`
      : !openAt || !deadline ? tx("Isi waktu dibuka dan deadline.") : deadline <= openAt ? tx("Deadline harus setelah waktu dibuka.") : deadline <= Date.now() ? tx("Deadline sudah lewat.") : "";
    if (err) return ($("#tkErr").textContent = err);
    const tid = newId();
    const meta = { title: $("#tkTitle").value.trim(), course: $("#tkCourse").value.trim(), mode: $("#tkMode").value, openAt, deadline, n, total: qs.length,
      limit, nim: $("#tkNim").checked, ...($("#tkNim").checked && $("#tkOnly").checked ? { only: true } : {}), reveal: $("#tkMode").value === "ujian" && $("#tkReveal").checked, toRekap: $("#tkToRekap").checked, created: TS,
      kinds: Object.fromEntries(Object.keys(kindsOf(qs)).map((k) => [k, true])) };
    const QS = {}, KEYS = {}, RS = {};
    qs.forEach((x, i) => {
      const m = isMulti(x);
      QS[i] = { text: x.text, options: x.options, tf: !!x.tf, lim: ((fileTime && x.time) || limit) * (x.tfr ? 2 : 1), // B/S + alasan: dua langkah, waktu dua kali
        ...(m ? { multi: true } : {}) };
      // teks alasan di rs/{i}: rules baru membukanya setelah BENAR/SALAH terkunci di tf/{uid}/{i}
      if (x.tfr) { Object.assign(QS[i], { tfr: true, lock: true }); delete QS[i].options; RS[i] = x.options; }
      KEYS[i] = { c: m ? keyMask(x) : x.tfr ? tfrCode(x) : x.correct, expl: x.expl || "", ...(m ? { multi: true } : {}), ...(x.tfr ? { tfr: true } : {}) };
    });
    try {
      const ro = api.roster ? api.roster(meta.course) : null;
      if (meta.only && !ro) return ($("#tkErr").textContent = tx`Belum ada daftar peserta untuk "${meta.course || tx("(tanpa mata kuliah)")}". Impor dulu di tab Rekap, atau matikan Hanya NIM terdaftar.`);
      if (ro) meta.listed = true;
      await db.set(`tasks/${tid}`, { meta, qs: QS, rs: RS, keys: KEYS, ...(ro ? { allow: Object.fromEntries(Object.keys(ro).map((n) => [n, true])) } : {}) });
      $("#tkForm").classList.add("hidden"); formFor = null;
      try { await navigator.clipboard.writeText(link(tid)); } catch {}
      $("#tkMsg").textContent = tx`Tugas dibuat. Link (sudah disalin bila diizinkan browser): ${link(tid)}`;
      $("#tkPanel").open = true; if (window.kuisSetTab) window.kuisSetTab("tugas");
    } catch (e2) { $("#tkErr").textContent = tx("Gagal membuat tugas: ") + (e2.code || e2.message); }
  };

  return {
    openForm,
    syncRoster: () => syncAllow(Object.entries(data).filter(([, t]) => t && t.meta)),
    setAllowed(ok) {
      if (unsub) { unsub(); unsub = null; }
      data = {}; $("#tkPanel").classList.toggle("hidden", !ok);
      if (ok) unsub = db.on("tasks", (v) => { data = v || {}; render(); });
    },
  };
}
