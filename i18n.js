// Dwibahasa antarmuka: Indonesia (bawaan) dan Inggris.
// Teks Indonesia di kode/HTML menjadi kunci; terjemahannya ada di en.js (hanya dimuat bila bahasa Inggris dipilih).
// Bahasa: ?lang=en|id di alamat menang, lalu pilihan terakhir di perangkat ini, lalu Indonesia.
// Yang TIDAK diterjemahkan: isi soal, nama mata kuliah, dan nilai yang disimpan di basis data (tetap bentuk Indonesia, diterjemahkan saat tampil).
const params = new URLSearchParams(location.search);
const saved = () => { try { return localStorage.getItem("kuislive_lang"); } catch { return null; } };
export const LANG = [params.get("lang"), saved()].find((x) => x === "en" || x === "id") || "id";
export const isEN = LANG === "en";
export const LOCALE = isEN ? "en-GB" : "id-ID";
export const LANGQ = isEN ? "&lang=en" : ""; // ditambahkan ke link/QR agar HP mengikuti bahasa layar dosen
const M = isEN ? await import("./en.js?v=3") : {};
export const TEMPLATE_EN = M.TEMPLATE, PROMPT_EN = M.PROMPT;
const D = M.EN || {};

const norm = (s) => s.replace(/\s+/g, " ").trim();
export const missing = new Set(); // teks tanpa terjemahan; dipakai uji otomatis
// Satu segmen teks. \u0001k\u0001 = tempat nilai ke-k; di kunci kamus ditulis {0}, {1}, ... menurut urutan muncul.
function seg(x) {
  const ids = [], key = norm(x.replace(/\u0001(\d+)\u0001/g, (_, k) => { if (!ids.includes(k)) ids.push(k); return `{${ids.indexOf(k)}}`; }));
  if (!/[A-Za-z]{2}/.test(key.replace(/\{\d+\}/g, ""))) return x;
  if (!(key in D)) { missing.add(key); return x; }
  return x.match(/^\s*/)[0] + D[key].replace(/\{(\d+)\}/g, (_, n) => `\u0001${ids[n]}\u0001`) + x.match(/\s*$/)[0];
}
// tx("teks") atau tx`teks ${nilai}`. Untuk potongan HTML, yang diterjemahkan hanya teks di antara tag serta title/placeholder;
// nilai yang disisipkan (nama, judul, soal) tidak pernah diterjemahkan.
export function tx(s, ...v) {
  let r = typeof s === "string" ? s : s.reduce((a, p, i) => `${a}\u0001${i - 1}\u0001${p}`);
  if (isEN) r = !/<[a-z/]/i.test(r) ? seg(r) : r.split(/(<[^>]*>)/).map((p) => p.startsWith("<")
    ? p.replace(/(title|placeholder)="([^"]*)"/g, (_, a, t) => `${a}="${seg(t)}"`) : seg(p)).join("");
  if (isEN) r = r.replace(/(\u0001(\d+)\u0001 )(question|participant|student|member|group|row|course|assignment)s\b/g, (m, a, k, w) => (String(v[k]) === "1" ? a + w : m)); // 1 question, 2 questions
  return r.replace(/\u0001(\d+)\u0001/g, (_, k) => String(v[k]));
}
// Angka desimal untuk tampilan (CSV tetap memakai koma, sesuai pengaturan Excel Indonesia).
export const dec = (s) => (isEN ? String(s) : String(s).replace(".", ","));
// Huruf jawaban Benar/Salah disimpan sebagai B/S; tampil T/F dalam bahasa Inggris.
export const tfLetter = (a) => (isEN ? String(a).replace(/^[BS](?=$|-)/, (c) => (c === "B" ? "T" : "F")) : a);
export const tfWord = (w) => (isEN ? { Benar: "True", Salah: "False", BENAR: "TRUE", SALAH: "FALSE" }[w] || w : w);

/* ---------- Teks statis di HTML ---------- */
if (isEN) {
  const has = (t) => Object.hasOwn(D, t);
  const walk = (e) => {
    if (e.tagName === "SCRIPT" || e.tagName === "STYLE") return;
    for (const a of ["title", "placeholder"]) { const t = e.getAttribute(a); if (t) e.setAttribute(a, seg(t)); }
    if (has(norm(e.innerHTML))) { e.innerHTML = D[norm(e.innerHTML)]; return; }
    for (const c of [...e.childNodes]) { if (c.nodeType === 3) c.data = seg(c.data); else if (c.nodeType === 1) walk(c); }
  };
  walk(document.body);
  document.title = seg(document.title);
  document.querySelectorAll('a[href^="panduan.html"]').forEach((a) => a.setAttribute("href", a.getAttribute("href").replace("panduan.html", "guide.html")));
}
document.documentElement.lang = LANG;

/* ---------- Tombol ID | EN ---------- */
document.querySelectorAll("[data-langswitch]").forEach((box) => {
  box.className = "langswitch"; box.setAttribute("role", "group"); box.setAttribute("aria-label", "Bahasa / Language");
  box.innerHTML = [["id", "ID", "Bahasa Indonesia"], ["en", "EN", "English"]].map(([k, l, t]) => `<button type="button" data-lang="${k}" lang="${k}" title="${t}" aria-pressed="${k === LANG}">${l}</button>`).join("");
  box.onclick = (e) => {
    const b = e.target.closest("[data-lang]"); if (!b || b.dataset.lang === LANG) return;
    try { localStorage.setItem("kuislive_lang", b.dataset.lang); } catch {}
    const u = new URL(location.href); u.searchParams.set("lang", b.dataset.lang); location.replace(u);
  };
});
