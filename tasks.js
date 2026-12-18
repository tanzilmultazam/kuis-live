// Penugasan mandiri (dikerjakan sendiri lewat link, tanpa dosen menyalakan sesi).
// Data: tasks/{tid}/meta {title, course, mode: "latihan"|"ujian", openAt, deadline, n, total, limit, nim, reveal, toRekap, created, [graded]}
//       tasks/{tid}/qs/{i}   {text, options, tf, lim}   (tanpa kunci; HP hanya bisa membaca soal yang sudah dibuka, lihat rules)
//       tasks/{tid}/keys/{i} {c, expl}                  (Latihan: terbaca setelah menjawab; Ujian: hanya dosen, atau setelah deadline bila reveal)
//       subs/{uid} {name, nim, pick: {i: posisi}, code, start}, opens/{uid}/{i} = waktu server, answers/{uid}/{i} {c, at}, fin/{uid}
//       results/{uid} dan byCode/{code} = {name, nilai, correct, n} ditulis dosen saat penilaian (otomatis setelah deadline).
import { $, esc, parseQuestions, kindsOf, isMulti, keyMask, tfrCode, keyFrac, fmtNum } from "./common.js?v=14";

const pad = (n) => String(n).padStart(2, "0");
const toLocal = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmt = (ms) => new Date(ms).toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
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

export function initTasks(db, TS, api) {
  let data = {}, unsub = null, formFor = null;
  const link = (tid) => `${location.href.replace(/host\.html.*$/, "").split("?")[0]}tugas.html?t=${tid}${api.demo ? "&demo=1" : ""}`;
  const now = () => Date.now() + db.serverOffset();

  function render() {
    const rows = Object.entries(data).filter(([, t]) => t && t.meta).sort((a, b) => b[1].meta.created - a[1].meta.created);
    $("#tkEmpty").classList.toggle("hidden", !!rows.length);
    $("#tkList").innerHTML = rows.length ? `<tr><th>Tugas</th><th>Mode</th><th>Dibuka – deadline</th><th>Mengerjakan</th><th>Selesai</th><th>Status</th><th></th></tr>` +
      rows.map(([tid, t]) => {
        const m = t.meta, nSub = Object.keys(t.subs || {}).length, nFin = Object.keys(t.fin || {}).length;
        const st = m.graded ? "Dinilai" : now() > m.deadline ? "Ditutup, menunggu nilai" : now() < m.openAt ? "Belum dibuka" : "Dibuka";
        return `<tr><td>${esc(m.title)}<br><span class="muted">${esc(m.course || "")} · ${m.n} dari ${m.total} soal</span></td><td>${m.mode === "ujian" ? "Ujian" : "Latihan"}</td>
          <td>${fmt(m.openAt)}<br>${fmt(m.deadline)}</td><td>${nSub}</td><td>${nFin}</td><td>${st}</td>
          <td style="text-align:right;white-space:nowrap"><button class="btn small" data-tk="copy" data-id="${tid}">Salin link</button>
          ${now() > m.deadline ? `<button class="btn ghost small" data-tk="grade" data-id="${tid}">${m.graded ? "Nilai ulang" : "Nilai"}</button>` : ""}
          <button class="btn ghost small" data-tk="res" data-id="${tid}">Hasil</button>
          <button class="btn ghost small" data-tk="del" data-id="${tid}">Hapus</button></td></tr>`;
      }).join("") : "";
    // penilaian otomatis: tugas yang sudah lewat deadline dan belum dinilai
    for (const [tid, t] of rows) if (!t.meta.graded && now() > t.meta.deadline && !grading.has(tid)) grade(tid);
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
      if (t.meta.toRekap && g.length && !t.meta.rekapId) {
        const rid = newId();
        await db.set(`rekap/${rid}`, { course: t.meta.course || "Tanpa mata kuliah", title: `${t.meta.mode === "ujian" ? "Ujian" : "Latihan"}: ${t.meta.title}`,
          date: ymd(t.meta.deadline), nQ: t.meta.n, saved: TS,
          rows: g.map((r) => ({ name: r.name + (r.nim ? " / " + r.nim : ""), nim: r.nim || "", score: r.correct * 1000, correct: r.correct, nilai: r.nilai })) });
        await db.set(`tasks/${tid}/meta/rekapId`, rid);
      }
    } catch (err) { $("#tkMsg").textContent = "Gagal menilai: " + (err.code || err.message); }
    finally { grading.delete(tid); }
  }

  $("#tkList").onclick = async (e) => {
    const b = e.target.closest("[data-tk]"); if (!b) return;
    const tid = b.dataset.id, t = data[tid]; if (!t) return;
    if (b.dataset.tk === "copy") {
      try { await navigator.clipboard.writeText(link(tid)); $("#tkMsg").textContent = "Link disalin: " + link(tid); }
      catch { $("#tkMsg").textContent = "Link: " + link(tid); }
    }
    if (b.dataset.tk === "grade") { await grade(tid); $("#tkMsg").textContent = `"${t.meta.title}" dinilai.`; }
    if (b.dataset.tk === "del" && confirm(`Hapus tugas "${t.meta.title}" beserta semua jawaban mahasiswa? Rekap nilai yang sudah tersimpan tidak ikut terhapus.`)) await db.set(`tasks/${tid}`, null);
    if (b.dataset.tk === "res") {
      const g = gradeTask(t), keysOk = !!t.keys;
      $("#tkRes").innerHTML = `<h3>${esc(t.meta.title)}</h3>` + (g.length ? `<table><tr><th>Nama</th><th>NIM</th><th>Dijawab</th><th>Benar</th><th>Nilai</th><th>Selesai</th></tr>` +
        g.map((r) => `<tr><td>${esc(r.name)}${r.extra ? ' <span class="warnchip" title="Membuka soal lebih dari jatah (mungkin mengakali aplikasi)">⚠</span>' : ""}</td><td>${esc(r.nim || "-")}</td><td>${r.answered}/${r.n}</td><td>${keysOk ? fmtNum(r.correct) : ""}</td><td><b>${keysOk ? r.nilai : ""}</b></td><td>${r.fin ? "✔" : ""}</td></tr>`).join("") + "</table>"
        : `<p class="muted">Belum ada yang mengerjakan.</p>`);
    }
  };

  // Formulir "Jadikan tugas" dari baris bank soal
  function openForm(id) {
    const q = api.bank()[id]; if (!q) return;
    let total; try { total = parseQuestions(q.csv).length; } catch (err) { return alert("Soal tidak valid: " + err.message); }
    formFor = id;
    $("#tkFormTitle").textContent = `Jadikan tugas: ${q.title} (${total} soal)`;
    $("#tkTitle").value = q.title; $("#tkCourse").value = q.course || "";
    $("#tkN").value = String(Math.min(10, total)); $("#tkN").max = String(total);
    $("#tkOpen").value = toLocal(Date.now()); $("#tkDeadline").value = toLocal(Date.now() + 7 * 864e5);
    $("#tkLimit").value = String(q.limit || 30);
    $("#tkErr").textContent = ""; $("#tkForm").classList.remove("hidden");
    syncMode(); $("#tkForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  const syncMode = () => {
    const uj = $("#tkMode").value === "ujian";
    $("#tkRevealBox").classList.toggle("hidden", !uj);
    $("#tkToRekap").checked = uj;
    $("#tkModeInfo").textContent = uj ? "Ujian: kunci tidak tampil. Nilai dihitung otomatis setelah deadline (saat layar dosen dibuka), masuk rekap, dan dilihat mahasiswa lewat link yang sama."
      : "Latihan: kunci dan pembahasan tampil setelah tiap soal dijawab; nilai langsung keluar.";
  };
  $("#tkMode").onchange = syncMode;
  $("#tkCancel").onclick = () => { $("#tkForm").classList.add("hidden"); formFor = null; };
  $("#tkCreate").onclick = async () => {
    const q = api.bank()[formFor]; if (!q) return;
    const qs = parseQuestions(q.csv), n = Math.floor(Number($("#tkN").value));
    const openAt = new Date($("#tkOpen").value).getTime(), deadline = new Date($("#tkDeadline").value).getTime();
    const limit = Number($("#tkLimit").value);
    const err = !$("#tkTitle").value.trim() ? "Isi judul." : !(n >= 1 && n <= qs.length) ? `Jumlah soal 1-${qs.length}.`
      : !openAt || !deadline ? "Isi waktu dibuka dan deadline." : deadline <= openAt ? "Deadline harus setelah waktu dibuka." : deadline <= Date.now() ? "Deadline sudah lewat." : "";
    if (err) return ($("#tkErr").textContent = err);
    const tid = newId();
    const meta = { title: $("#tkTitle").value.trim(), course: $("#tkCourse").value.trim(), mode: $("#tkMode").value, openAt, deadline, n, total: qs.length,
      limit, nim: $("#tkNim").checked, reveal: $("#tkMode").value === "ujian" && $("#tkReveal").checked, toRekap: $("#tkToRekap").checked, created: TS,
      kinds: Object.fromEntries(Object.keys(kindsOf(qs)).map((k) => [k, true])) };
    const QS = {}, KEYS = {};
    qs.forEach((x, i) => {
      const m = isMulti(x);
      QS[i] = { text: x.text, options: x.options, tf: !!x.tf, lim: x.time || limit, ...(m ? { multi: true } : {}) };
      if (x.tfr) QS[i].tfr = true;
      KEYS[i] = { c: m ? keyMask(x) : x.tfr ? tfrCode(x) : x.correct, expl: x.expl || "", ...(m ? { multi: true } : {}), ...(x.tfr ? { tfr: true } : {}) };
    });
    try {
      await db.set(`tasks/${tid}`, { meta, qs: QS, keys: KEYS });
      $("#tkForm").classList.add("hidden"); formFor = null;
      try { await navigator.clipboard.writeText(link(tid)); } catch {}
      $("#tkMsg").textContent = `Tugas dibuat. Link (sudah disalin bila diizinkan browser): ${link(tid)}`;
      $("#tkPanel").open = true;
    } catch (e2) { $("#tkErr").textContent = "Gagal membuat tugas: " + (e2.code || e2.message); }
  };

  return {
    openForm,
    setAllowed(ok) {
      if (unsub) { unsub(); unsub = null; }
      data = {}; $("#tkPanel").classList.toggle("hidden", !ok);
      if (ok) unsub = db.on("tasks", (v) => { data = v || {}; render(); });
    },
  };
}
