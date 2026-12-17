export const SHAPES = ["▲", "◆", "●", "■"];
export const LETTERS = ["A", "B", "C", "D"];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (s) => document.querySelector(s);
export const show = (id) => { document.querySelectorAll("[data-screen]").forEach((e) => e.classList.toggle("hidden", e.id !== id)); };

// Poin: 1000 bila menjawab seketika, turun linear sampai 500 di detik terakhir. Salah/tidak menjawab = 0.
export function points(elapsedMs, limitMs) {
  const f = Math.min(Math.max(elapsedMs / limitMs, 0), 1);
  return Math.round(1000 * (1 - f / 2));
}

/* ---------- Parser soal ----------
 Format 1 (Benar/Salah): pernyataan ; kunci (B/S/Benar/Salah) ; penjelasan(opsional)
 Format 2 (Pilihan ganda): soal ; opsi A ; opsi B ; opsi C ; opsi D ; kunci (A-D) ; penjelasan(opsional)
 Pemisah: tab (tempel dari Excel), titik koma, atau koma. Baris diawali # diabaikan. */
function splitLine(line, d) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"' && cur === "") q = true;
    else if (ch === d) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim()); return out;
}
const TF = { B: 0, BENAR: 0, T: 0, TRUE: 0, S: 1, SALAH: 1, F: 1, FALSE: 1 };

export function parseQuestions(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (!lines.length) throw new Error("Tidak ada soal.");
  const d = lines.some((l) => l.includes("\t")) ? "\t" : lines.some((l) => l.includes(";")) ? ";" : ",";
  const qs = [], errs = [];
  lines.forEach((line, i) => {
    const c = splitLine(line, d);
    if (i === 0 && /^(soal|pernyataan|question)$/i.test(c[0])) return;
    const k2 = (c[1] || "").toUpperCase();
    if (c.length <= 3 && k2 in TF) {
      qs.push({ text: c[0], options: ["Benar", "Salah"], correct: TF[k2], expl: c[2] || "", tf: true });
      return;
    }
    const opts = c.slice(1, 5).filter((x) => x !== "");
    const key = (c[5] || "").toUpperCase().trim();
    const ci = LETTERS.indexOf(key);
    if (!c[0] || opts.length < 2 || ci < 0 || ci >= opts.length) { errs.push(`Baris ${i + 1}: format tidak dikenali`); return; }
    qs.push({ text: c[0], options: opts, correct: ci, expl: c[6] || "", tf: false });
  });
  if (errs.length) throw new Error(errs.slice(0, 5).join("\n"));
  if (!qs.length) throw new Error("Tidak ada soal yang valid.");
  return qs;
}
