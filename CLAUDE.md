# Kuis Live: panduan pengembangan

Aplikasi kuis kelas langsung (mirip Kahoot) milik dosen Hukum Siber dan Blockchain, UMSIDA. Dipakai untuk post-test setelah kuliah, dengan peringkat langsung dan pacuan kuda.

- Layar dosen: https://tanzilmultazam.github.io/kuis-live/host.html
- Layar mahasiswa: https://tanzilmultazam.github.io/kuis-live/index.html (masuk lewat QR/PIN)
- Hosting: GitHub Pages dari branch `main`, root. Setiap push ke `main` tayang dalam ~1 menit.
- Backend: Firebase proyek `kuis-live-umsida`, Realtime Database di `asia-southeast1`, paket Spark (gratis).

## Arsitektur

Situs statis, tanpa build step, tanpa framework. ES modules langsung di browser.

| File | Isi |
|---|---|
| `host.html`, `host.js` | Layar dosen: login Google, bank soal, pengaturan sesi, lobi, soal, jawaban, pacuan, hasil akhir, CSV |
| `index.html`, `player.js` | Layar mahasiswa (HP): PIN + Nama/NIM, tombol jawaban, hasil per soal |
| `tugas.html`, `tugas.js` | Layar mahasiswa untuk tugas mandiri (link `tugas.html?t={tid}`): masuk, buka soal satu per satu, kode cek nilai, lihat nilai setelah deadline |
| `tasks.js` | Layar dosen untuk tugas mandiri: *Jadikan tugas* dari bank soal, daftar tugas, penilaian otomatis setelah deadline ke rekap |
| `db.js` | Adapter basis data. Dua mode: Firebase (normal) dan demo lokal (`?demo=1`, BroadcastChannel; tab dosen = "server") |
| `common.js` | Parser soal CSV, rumus poin, helper DOM |
| `rekap.js` | Rekap nilai lintas kuis per mata kuliah: simpan, impor CSV hasil lama, pencocokan mahasiswa (NIM, cadangan nama), unduh CSV |
| `siakad.js` | Isi file nilai SIAKAD (xlsx) dari rekap: baca/tulis zip+XML sendiri (tanpa pustaka), centang kuis per kolom, hitung ulang rumus |
| `i18n.js`, `en.js` | Dwibahasa ID/EN: `tx()`, tombol ID \| EN, terjemahan HTML statis; `en.js` = kamus Inggris + template soal dan prompt AI versi Inggris (dimuat hanya bila EN) |
| `config.js` | Konfigurasi Firebase (apiKey memang publik; keamanan ada di rules) |
| `database.rules.json` | Rules Realtime Database. Email dosen ditulis `EMAIL_DOSEN_1/2` (placeholder) |
| `panduan.html`, `guide.html` | Panduan dosen + mahasiswa + FAQ (statis), Indonesia dan Inggris. Perbarui bila alur atau pengaturan berubah |
| `style.css` | Semua gaya |

### Model data (Realtime Database)

```
roster/{kunci matkul}    {course, rows: {nim: nama}, updated, [teams: {nim: nomor kelompok}]}   daftar peserta; hanya dosen (courseKey() di rekap.js)
bank/{quizId}            {title, limit, csv, n, updated, [course], [used], [stats: {kunci: {p, D, n, at, flag}}]}   hanya akun dosen yang diizinkan; course = mata kuliah (tab kategori di bank soal)
rekap/{id}               {course, title, date, nQ, saved, rows: [{name, nim, score, correct, nilai, [team], [key]}], [siakad: {"Quiz|CPMK0146": true, ...}]}  hanya akun dosen
games/{pin}/host         uid dosen pembuat sesi             hanya email dosen yang diizinkan
games/{pin}/state        {phase, idx, qKey, total, limitMs, nOpt, labels, startAt, [multi], [tfr, tfLock, step, tfMs], [text, options], [correct], [teams, kinds] (lobi)}
games/{pin}/players/{uid}  {name: "Nama / NIM", at, [team]}   ditulis mahasiswa sendiri; ubah/hapus (keluar) hanya saat fase lobby
games/{pin}/nims/{nim}     uid pemilik NIM (satu NIM satu perangkat per sesi); hanya pemilik yang bisa menghapus, dosen lewat cascade
games/{pin}/tf/{qKey}/{uid}  0|1   pilihan BENAR/SALAH soal B/S + alasan; HP menguncinya saat diklik, rules menolak perubahan setelah state.step = 1; bila state.tfLock, answers.c harus memuat pilihan ini dan baru diterima saat step = 2
games/{pin}/answers/{qKey}/{uid}  {c, at}                    sekali (bila state.multi: boleh diganti/dihapus sampai waktu habis), terbaca pemiliknya, hanya saat soal aktif, at = waktu server; c = indeks, bitmask 1-15 bila state.multi, atau kode 0-7 bila state.tfr
games/{pin}/scores/{uid} {name, score, correct, rank, of, last, [team: {k, score, rank, of, allOk}]}  ditulis dosen; terbaca hanya oleh pemilik uid dan dosen sesi
games (seluruhnya)       terbaca dosen; sesi dengan created < now - 7 hari boleh dihapus dosen (cleanOldSessions di host.js, .indexOn created)
tasks/{tid}/meta         {title, course, mode: latihan|ujian, openAt, deadline, n, total, limit, nim, reveal, toRekap, created, [kinds], [graded], [rekapId]}  terbaca semua yang login
tasks/{tid}/qs/{i}       {text, options, tf, lim, [multi], [tfr, lock]}   tanpa kunci; soal tfr + lock tanpa options (ada di rs); terbaca mahasiswa hanya setelah opens/{uid}/{i} ditulis (dan sampai deadline+10 menit, atau setelah deadline bila reveal)
tasks/{tid}/rs/{i}       [alasan]   teks alasan soal B/S + alasan; terbaca mahasiswa hanya setelah tf/{uid}/{i} ditulis (atau setelah deadline bila reveal dan sudah fin)
tasks/{tid}/tf/{uid}/{i} 0|1   pilihan BENAR/SALAH, sekali tulis; answers.c harus memuat pilihan ini
tasks/{tid}/keys/{i}     {c, expl}                  dosen; Latihan: mahasiswa setelah menjawab soal itu; Ujian+reveal: setelah deadline bila sudah fin
tasks/{tid}/nims/{nim}   uid (sekali, satu NIM satu pengerjaan; bila meta.only, NIM harus ada di allow)
tasks/{tid}/allow/{nim}  true   salinan NIM daftar peserta (terbaca per NIM, bukan daftar); disinkronkan syncAllow() di tasks.js selama tugas belum lewat deadline; meta.listed = ada daftar
tasks/{tid}/subs/{uid}   {name, nim, pick: {i: posisi}, code, start}   sekali, hanya dalam jendela openAt..deadline
tasks/{tid}/opens/{uid}/{i} = waktu server (sekali); answers/{uid}/{i} {c, at, [draft: true]} sekali (draft hanya soal multi: boleh diganti sampai waktu habis, tetap dinilai, kunci Latihan belum terbaca), at <= opens + lim*1000 + 2000; fin/{uid}
tasks/{tid}/results/{uid}, byCode/{code}  {name, nilai, correct, n}   ditulis dosen saat penilaian
```

Fase `state.phase`: `lobby` → `question` → `reveal` → `race` → (soal berikutnya) … → `end`.

### Prinsip yang harus dijaga

1. **Kunci jawaban tidak pernah keluar dari laptop dosen** sebelum soal ditutup. `state.correct` baru ditulis pada fase `reveal`. Penilaian dilakukan di `host.js`.
2. **Waktu jawab dicatat server** (`at: serverTimestamp`), dan rules menolak jawaban di luar `startAt + limitMs + 1000`.
3. **Soal tidak tampil di HP secara bawaan** (anti salin ke AI). Opsi `Tampilkan soal di HP` menambahkan `text`/`options` ke `state`.
4. **File soal dan email dosen tidak boleh masuk repo** (repo publik). `.gitignore` memblokir `*.csv`, `*.xlsx`, `soal*`, `hasil*`.
5. **Rules di repo memakai placeholder email.** Versi aktif (dengan email asli) hanya di Firebase Console > Realtime Database > Rules. Bila rules diubah, ganti placeholder dengan email asli saat memasang di console, dan jangan commit email asli.

## Cara kerja saat mengubah kode

1. Uji lokal tanpa Firebase: `python3 -m http.server 8000`, buka `host.html?demo=1`, lalu beberapa tab `index.html?demo=1`.
   Uji rules: `node tests/rules.mjs` (emulator Firebase, butuh Java dan berkas jar; lihat `tests/README.md`). Wajib bila `database.rules.json` berubah.
   Uji koneksi HP: `node tests/koneksi.mjs` (SDK Firebase asli + rules + jaringan yang dimacetkan; lihat `tests/README.md`). Wajib bila `player.js` atau `db.js` berubah.
   Uji otomatis: `node tests/e2e.mjs` dan `node tests/i18n.mjs` (Playwright, mode demo, data fiktif; lihat `tests/README.md`). Wajib `0 gagal` sebelum push ke `main`; tambahkan skenario untuk fitur baru.
2. **Naikkan penanda versi** di semua impor dan tag `<script>` (`?v=N`) setiap kali file JS berubah, agar browser tidak memakai cache lama (GitHub Pages cache ±10 menit).
3. Commit dan push ke `main`, tunggu ±1 menit, lalu cek file yang tayang dengan `fetch(..., {cache: "no-store"})`.
4. Bila mengubah struktur data, perbarui `database.rules.json` dan pasang di Firebase Console (tab Rules > Publish).
5. Bahasa antarmuka: Indonesia (bawaan) dan Inggris; lihat *Dwibahasa*. Jangan gunakan `alert/confirm` baru tanpa alasan kuat.

## Dwibahasa (ID/EN)

- Teks ditulis dalam bahasa Indonesia di kode lewat `tx("...")` atau ``tx`... ${nilai}` ``; teks itu sekaligus kunci kamus di `en.js` (`{0}`, `{1}` = nilai sisipan). Menambah/mengubah teks = perbarui juga `en.js` (dan `guide.html`); `tests/i18n.mjs` gagal bila ada yang terlewat. HTML statis diterjemahkan otomatis per elemen/teks.
- Pilihan bahasa: `?lang=` > pilihan tersimpan (`kuislive_lang`) > Indonesia. Bahasa peramban tidak dipakai. Link/QR dan link tugas membawa `&lang=en` bila layar dosen berbahasa Inggris.
- **Data tidak bergantung bahasa**: `options` B/S = `["Benar","Salah"]` (ikut `qKey`), `state.labels` = `BENAR/SALAH`, jawaban `B/S`, `stats.flag`, dan `Tanpa mata kuliah` disimpan dalam bentuk Indonesia; terjemahkan hanya saat tampil (`tfWord`, `tfLetter`, `tx`). Isi soal tidak pernah diterjemahkan.
- CSV hasil berjudul kolom Inggris bila diunduh dari antarmuka Inggris (tetap `;` dan koma desimal); `parseHasilCsv` menerima keduanya. Nama file cadangan tetap `kuislive-cadangan-*` (dikecualikan git).
- Batas: `tfCue()`, serta ciri kesamaan kata dan kata mutlak/negasi di `guessSim()`, hanya memakai daftar kata Indonesia. Untuk soal Inggris hanya ciri panjang yang berlaku; `looksEnglish()` memunculkan catatan di *Uji tebakan*.

## Format soal (CSV, pemisah `;` atau tab)

- Benar/Salah: `pernyataan ; B/S ; penjelasan`
- Pilihan ganda (2–4 opsi): `soal ; A ; B ; C ; D ; kunci A-D ; penjelasan`
- Pilihan ganda lebih dari satu jawaban: kolom kunci berisi beberapa huruf (`AC`, `A,C`, `A dan C`). Minimal 3 opsi dan minimal satu pengecoh. Di memori `q.correct` berupa larik (`[0,2]`), lihat `isMulti/keysOf/answerFrac/keyFrac` di `common.js`. Jawaban berupa bitmask (A=1, B=2, C=4, D=8) yang ditulis ulang pada tiap klik, tanpa tombol Kirim (live: `saveMulti()`, `at` = perubahan terakhir, soal tidak ditutup saat semua sudah menjawab; tugas: `saveDraft()` lalu `lockMulti()` saat waktu habis atau tombol *Lanjut*); `state.multi = true` (live) atau `qs/{i}/multi` + `keys/{i} = {c: bitmask, multi: true}` (tugas). Nilai soal = max(0, kunci terpilih − pengecoh terpilih) / jumlah kunci; poin live = poin kecepatan × nilai itu; `correct` dan `perQ` bisa pecahan (CSV memakai koma desimal). Jumlah kunci tidak diberitahukan ke mahasiswa.
- Benar/Salah + alasan: `pernyataan ; B/S ; alasan A ; alasan B ; alasan C ; alasan D ; kunci alasan A-D ; penjelasan ; waktu` (dikenali bila kolom 2 = B/S dan kolom 7 = satu huruf A-D). Di memori `{tfr: true, tfKey: 0|1, options: alasan, correct: indeks alasan}`. Tampil dua langkah: BENAR/SALAH dulu, lalu alasan (pilihan pertama terkunci saat diklik; langkah 2 terbuka saat waktu habis, semua sudah memilih, atau dosen menekan *Lanjut ke alasan*). Proyektor menampilkan BENAR/SALAH di kedua langkah. Live: `openReasons()` di `host.js` menulis `state.step = 2`, `tfMs` (awal langkah 2) dan `limitMs = tfMs + waktu`; tiap langkah mendapat waktu penuh, poin dihitung sejak langkah 2, teks alasan baru dikirim di langkah 2, B/S tidak dipilih = tidak menjawab. Tugas: `qs/{i}/lim` = 2 × waktu, klik mengunci B/S. Pilihan langkah 1 dikunci di server oleh rules (`games/{pin}/tf`, `tasks/{tid}/tf`), bukan hanya di HP; tugas lama tanpa `lock` tetap memakai kunci di perangkat; kode jawaban = B/S × 4 + alasan (0-7), `state.tfr` / `qs/{i}/tfr`, kunci tugas `keys/{i} = {c: kode, tfr: true}`. Nilai 1 hanya bila keduanya tepat; alasan salah menggugurkan B/S (0). `lengthBias` (alasan) dan `tfCue` (pernyataan) ikut memeriksa. Analisis butir menghitung "tepat B/S tetapi alasan salah"; CSV hasil menulis jawaban sebagai `S-C`.
- Kolom terakhir opsional `waktu` (detik, 5-300) untuk waktu per soal: B/S kolom ke-4, PG kolom ke-8. Dipakai hanya bila dosen mencentang *Pakai kolom waktu dari file soal* (`#fileTime` live, `useFileTime`; `#tkFileTime` tugas); bawaan mati sejak 21 Des 2026 karena dosen mengira Waktu per soal berlaku untuk semua. `qLimit(q)` di `host.js` memakai nilai ini untuk hitung mundur, `state.limitMs`, batas terlambat, dan poin; tugas menyimpan `qs/{i}/lim`.
- Teks yang mengandung `;` diapit tanda kutip ganda. Baris diawali `#` diabaikan. Baris judul `soal;...` dilewati.
- Template (format + kaidah mutu soal) dan prompt AI pembuat soal dibuat di browser dari `TEMPLATE` dan `PROMPT` di `common.js`, tombol *Unduh template soal* dan *Unduh prompt AI*.
- `lengthBias()` di `common.js` memperingatkan bila kunci terlalu sering menjadi opsi terpanjang (peringatan saat simpan/impor, label ⚠ di bank soal). Latar: kuis Bab 7 pada 17 Des 2026 bisa ditebak dari panjang opsi.
- CSV hasil: `S1..Sn` benar/salah, `J1..Jn` huruf yang dipilih, `W1..Wn` waktu jawab (detik), baris `KUNCI` di bawah.

## Pengaturan sesi lain

- *Jumlah soal* (kosong = semua): `pickQuestions()` di `common.js` mengambil N soal acak per sesi dengan jatah per jenis soal sebanding isi bank (sisa terbesar; rotasi per jenis), urutan asli dipertahankan (lalu `shuffleQuiz` bila diacak). *Utamakan soal yang belum pernah keluar* (hanya kuis dari bank): riwayat di `bank/{id}/used` = {qKey: true} (qKey = hash teks+opsi), ditulis saat *Mulai kuis* (Batal di lobi tidak dihitung); bila soal baru kurang dari N, putaran dimulai ulang. Riwayat ikut tersimpan saat soal diedit.
- *Lanjut otomatis* (mati/5/8/12/20 detik): setelah *Mulai kuis*, layar kunci (reveal) dan pacuan berganti sendiri lewat `autoSchedule()`; soal sudah tertutup sendiri saat waktu habis/semua menjawab. Tombol *Jeda otomatis* menahan hitung mundur; klik manual tetap bisa. Nilai ikut disimpan di salinan sesi. Tab dosen harus tetap terlihat (browser memperlambat timer tab tersembunyi).
- *Acak urutan soal* dan *Acak urutan opsi* (pilihan ganda; B/S tidak diacak): diacak sekali per sesi di `shuffleQuiz()`, sama untuk semua peserta karena opsi tampil di proyektor. Kunci dipetakan ulang.
- *Wajib isi NIM*: tidak disimpan di pengaturan, selalu menyala saat layar dosen dibuka (19 Des 2026: pengaturan mati yang terbawa membuat kolom NIM hilang di sesi kelas). Bila mati, `state.nim = false` saat lobi, kolom NIM disembunyikan di HP dan nama disimpan tanpa NIM (untuk kegiatan non-kelas). Nama tidak boleh berisi angka; NIM hanya angka 8-15 digit.

## Analisis butir soal

- Di layar Hasil akhir: p (proporsi benar), D (atas 27% - bawah 27%), sebaran jawaban, catatan otomatis (D negatif, daya beda rendah, terlalu mudah/sulit, pengecoh tak dipilih). Bisa diunduh CSV.
- Soal lebih dari satu jawaban: p memakai nilai sebagian; sebaran menghitung tiap huruf yang dipilih (satu peserta bisa menyumbang ke beberapa huruf). `lengthBias()` menandai soal multi bila kunci terpendek pun lebih panjang dari semua pengecoh.
- `tfCue()` di `common.js`: peringatan bila pernyataan B/S berkata mutlak hampir selalu berkunci S. Digabung dengan `lengthBias()` di `qualityWarnings()`.
- `guessSim()` di `common.js` (tombol *Uji tebakan* di editor, ikut `qualityWarnings()`): simulasi menebak dari satu ciri teks (kesamaan kata soal-kunci, peringkat panjang karakter, jumlah kata, kata mutlak/negasi) untuk PG satu jawaban dan alasan B/S; seri = pilih acak. ⚠ bila z ≥ 2,5 terhadap tebakan acak dan n ≥ 8 (ambang tetap 22-28% terlalu sempit untuk paket kecil). Latar: audit bank soal 19 Des 2026 (kesamaan kata 37%).

## Mode kelompok

- Dosen memilih jumlah kelompok (pengaturan *Mode*) dan cara nilai: rata-rata poin anggota (anggota salah/tidak menjawab = 0) atau poin hanya bila semua anggota benar.
- Mahasiswa memilih nomor kelompok saat masuk (kelompok ditentukan offline), atau Mode `list` (*Kelompok: sesuai daftar mata kuliah*): kelompok dari `roster/{matkul}/teams` = {nim: k} (impor CSV NIM;Nama;Kelompok, `parseTeamText` di `rekap.js`), dicocokkan lewat NIM (`teamOf` di `host.js`, butuh NIM wajib), `state.teamList = true`, HP tidak memilih kelompok dan nomornya dikirim lewat `scores/{uid}/team/k` saat lobi. Pembagi poin kelompok = anggota terdaftar (`listSize`), sehingga yang tidak hadir = 0; NIM di luar daftar dinilai individu. Ubah data dan keluar hanya bisa di lobi; rules menolaknya setelah kuis dimulai.
- Rekap kelompok (`T` di `host.js`) juga hanya di memori tab dosen. Pacuan menampilkan kelompok; pilihan kendaraan kuda/mobil balap.

## Rekap nilai

- Gabung/pisah: centang baris lalu *Gabungkan baris terpilih* (mis. NIM salah ketik). Disimpan sebagai `rows/{k}/key` = kunci baris tujuan (ber-NIM, paling sering ikut, seri: terbaru). *Pisahkan lagi* menghapus `key`.
- *Hapus semua rekap mata kuliah ini*: konfirmasi ketik HAPUS.
- *Unduh semua kelas (Excel)* (`#rkAll`): `buildXlsx()` di `rekap.js` menulis xlsx sendiri (teks inline, satu sheet per mata kuliah, nama sheet ≤31 huruf unik) memakai `setZipText/writeZip` dari `siakad.js`; isi dari `tableOf(c)` yang juga dipakai CSV (termasuk peserta belum pernah ikut).
- *Hapus mahasiswa terpilih* (`#rkDel`, dua klik): hapus `rekap/{id}/rows/{k}` semua kuis (refs) + `roster/{kunci}/rows|teams/{nim}`. Baris rekap bisa jadi larik berlubang, jadi pembaca `rows` harus melewati null.
- Cadangan: *Unduh cadangan* (JSON `{app, version, exported, bank, rekap}`, nama `kuislive-cadangan-*.json`, diabaikan git) dan *Pulihkan dari cadangan* (hanya menambah id yang belum ada, tidak menimpa).

- Disimpan manual dari layar Hasil akhir (mata kuliah + tanggal), atau diimpor dari CSV hasil lama. Dosen bisa menghapus per kuis.
- Tabel rekap bawaan urut NIM; klik judul kolom (Nama, NIM, K1.., Ikut, Rata-rata) untuk mengurutkan, klik lagi untuk membalik. Nilai kosong selalu di bawah. Unduhan CSV mengikuti urutan tampilan.
- Pencocokan: kunci NIM (deret angka 8-15 digit terpanjang dalam nama); tanpa NIM, dicocokkan lewat nama yang dinormalisasi, dan ikut NIM bila nama itu hanya punya satu NIM. Masuk dua kali di satu kuis: diambil nilai tertinggi. Baris dengan nama sama tetapi NIM beda diberi ⚠.

## Ekspor ke SIAKAD

- Dosen mengunduh file isian nilai dari SIAKAD UMSIDA, memilihnya di panel *Isi file nilai SIAKAD* (di rekap), mencentang kuis per kolom, lalu mengunduh file yang sama untuk diunggah balik ke SIAKAD.
- Kolom dibaca dari file: label kelompok di baris judul (baris yang A-nya "NIM") + kode CPMK di baris bawahnya. Kunci kolom `Label|CPMK` disimpan di `rekap/{id}/siakad`.
- Nilai kolom = rata-rata nilai kuis yang dicentang (tidak ikut = 0), dibulatkan, **minimal 5** (SIAKAD menolak 0). Dasar nilai per kolom (pilihan di judul kolom): jumlah benar (bawaan, `nilai`) atau poin (`score / (nQ × 1000) × 100`, kecepatan ikut menentukan); disimpan sebagai nilai `"poin"` (bukan `true`) di `rekap/{id}/siakad/{kolom}`. Partisipasi = % kuis tercentang yang diikuti. Mahasiswa dicocokkan lewat NIM.
- Hanya `<v>` sel input yang dicentang yang diganti; Kehadiran, sel terkunci (mis. UTS yang sudah dikunci SIAKAD), sel rumus, proteksi, dan file lain dalam zip tidak diubah. Nilai tersimpan sel rumus dihitung ulang (`compileFormula`, hanya ROUND/IF/aritmetika; rumus bersama Excel `<f t="shared" si>` diturunkan dari sel induk lewat `shiftFormula`) dan `fullCalcOnLoad=1` dipasang.
- File SIAKAD berisi data mahasiswa: diproses di browser saja, tidak disimpan ke Firebase atau repo. Uji memakai file tiruan buatan openpyxl.

## Tugas mandiri

- Dari bank soal: *Jadikan tugas* → mode (Latihan/Ujian), dibuka, deadline, jumlah soal per mahasiswa, waktu per soal, wajib NIM, masuk rekap, (Ujian) tampilkan kunci setelah deadline. Soal dan kunci disalin ke `tasks/{tid}` (beku; edit bank tidak mengubah tugas).
- HP memilih N soal acak (`pick`), mengacak opsi per mahasiswa (benih = kode + nomor soal, stabil saat dimuat ulang), membuka soal satu per satu. Penilaian tidak pernah di HP untuk Ujian.
- Penilaian (`gradeTask`) berjalan otomatis di layar dosen untuk tugas yang lewat deadline dan belum `graded`; hanya posisi < n yang dihitung (⚠ bila mahasiswa membuka lebih dari jatah). Hasil ke `results`, `byCode`, dan rekap (`toRekap`).
- Soal selalu tampil di perangkat mahasiswa (tidak ada proyektor); pengaturan *Tampilkan soal di HP* hanya untuk kuis live.
- Batas yang diketahui: tanpa server, mahasiswa yang mengakali aplikasi bisa menulis `pick` lebih dari n untuk melihat soal lain (tidak menambah nilai, ditandai ⚠). Soal tampil di HP, jadi bisa disalin; waktu per soal yang pendek mengurangi ini.
- `window.kuisDemoDb` hanya ada di mode demo (pengait uji untuk memajukan deadline).

## Keterangan untuk mahasiswa

- `rulesHtml(kinds, opt)` di `common.js` menyusun panel *Jenis soal & cara penilaian*. Kuis live: `state.kinds` = {tf, mc, multi} (jumlah soal per jenis) ditulis saat lobi, tampil di layar tunggu HP; bila mode kelompok, `state.teamScore` (avg/all) ikut ditulis dan panel menampilkan bagian Kelompok (nomor kelompok peserta + cara nilai). Tugas: `meta.kinds` = {jenis: true} (jenis yang bisa muncul), tampil di layar masuk dan layar *Buka soal*. Perbarui teksnya bila rumus nilai berubah.

## Fitur dari audit 19 Des 2026

- Beranda dosen bertab (`#homeTabs`, `setTab()`, `window.kuisSetTab` dipakai uji): Bank soal & kuis live · Tugas mandiri · Rekap nilai, peserta & SIAKAD. Panel memakai `data-tabp`.
- Rekap tersimpan otomatis di layar Hasil akhir (sekali per sesi, `rekapId` di salinan sesi); *Simpan perubahan* menimpa entri yang sama.
- *Tutup soal sekarang* (`#btnCloseQ`) dan *Akhiri kuis di sini* (`.endEarly`, memotong `Q` ke soal yang sudah dimainkan).
- *Gabung / ganti nama mata kuliah* (`#mcBox` di rekap, dua langkah Periksa → Ya, pindahkan): ganti `course` di `rekap/*`, `bank/*`, `tasks/*/meta`, dan pindahkan `roster/{kunci}` (rows + teams digabung; nama daftar tujuan menang bila NIM sama). Pilihan mata kuliah rekap juga memuat mata kuliah yang hanya punya daftar peserta (tabel berisi daftar saja).
- Daftar peserta: impor .xlsx SIAKAD (`loadSiakad`) atau CSV NIM;Nama; beberapa file sekaligus digabung; `#roAppend` (bawaan menyala) menambah ke daftar lama, mati = ganti. Tanpa file: isian NIM + Nama, *Tambah mahasiswa* (`#roAdd`, menulis `rows/{nim}` saja; mata kuliah tanpa daftar minta klik kedua). Perubahan daftar langsung disalin ke `allow` tugas (`tasks.syncRoster()`), dan `syncAllow` menunggu `rosterReady()`. ⚠ NIM tidak terdaftar di lobi, rekap, hasil tugas; rekap menampilkan yang belum pernah ikut.
- NIM tidak terdaftar: tugas memperingatkan di layar masuk (klik Masuk lagi untuk lanjut) atau menolak bila `meta.only` (*Hanya NIM yang terdaftar*, ditegakkan rules). Kuis live: dosen menulis `scores/{uid}/nimWarn` saat lobi, HP menampilkan peringatan (perbaiki lewat Ubah data).
- Tugas > Hasil: *Unduh hasil (CSV)* (`taskCsv()` di `tasks.js`): ringkasan + `S1..S{total}` nilai per soal asli (kosong = tidak kebagian) + `W1..` detik (answers.at - opens) + baris peserta daftar yang belum mengerjakan.
- Tugas > Hasil: *Masukkan ke rekap* bila `toRekap` lupa dicentang (langsung dinilai ke rekap bila deadline lewat).
- Tugas > Hasil: ubah deadline (membuka penilaian ulang bila diperpanjang; rekap entri yang sama diperbarui, gabungan baris dipertahankan), *Lepas NIM / ulang pengerjaan*, daftar belum mengerjakan.
- Statistik butir per soal disimpan ke `bank/{id}/stats` saat Hasil akhir; label "⚠ n soal perlu ditinjau" (n ≥ 10 peserta).
- Data sesi > 7 hari dihapus otomatis saat dosen login (sesuai teks privasi).
- Belum: gambar pada soal, berbagi ke dosen lain.

## Firebase App Check

- Penyedia reCAPTCHA Enterprise (Fraud Defense), kunci situs publik `appCheckSiteKey` di `config.js`, domain terdaftar hanya `tanzilmultazam.github.io` (`appCheckHosts`). Di localhost/demo App Check tidak dimuat. TTL token 6 jam. Kuota gratis 10.000 penilaian/bulan.
- `db.js` memanggil `initializeAppCheck` setelah `initializeApp`; kegagalan (mis. pemblokir iklan) hanya peringatan di konsol.
- Status: mode pantau (Realtime Database dan Authentication **Unenforced**). Wajibkan hanya setelah metrik App Check menunjukkan hampir semua permintaan terverifikasi. Bila domain hosting berubah, tambahkan domain di kunci reCAPTCHA (Google Cloud > Security > Fraud Defense) dan di `appCheckHosts`.
- Teks privasi di `index.html`/`tugas.html` menyebut reCAPTCHA.

## Privasi

- Layar masuk mahasiswa memuat `<details class="privacy">`: data yang dicatat, tujuan, siapa yang melihat, lama simpan, kontak dosen. Perbarui teks ini bila data yang dicatat berubah.

## Layar HP yang tampak macet (31 Des 2026)

- Tidak ada kuota jawab per kelompok; rules dan kode menilai jawaban per `uid`. Laporan "HP freeze" saat kuis kelompok berasal dari keadaan yang tidak dijelaskan layar. Jangan pernah menampilkan tombol mati yang tampak normal: `.pbtn:disabled` redup + `#pOver` (waktu habis), `#p-miss` (B/S + alasan: langkah 1 terlewat).
- `#p-sent` menulis *Mengirim jawaban...* sampai server menerima, baru *Jawaban terkunci*. Halaman yang dimuat ulang memeriksa jawaban yang sudah tersimpan (`checkAnswered()`).
- Penjaga koneksi (`ping()` di `player.js`): tiap 8 detik membaca `games/{pin}/created`; tidak dijawab 5 detik (digandakan sampai 20) = `db.reconnect()`. `#netBar` tampil bila terputus > 2 detik.

## Batas yang diketahui

- Paket Spark: maksimal 100 koneksi serentak per proyek (aman ±90 mahasiswa).
- Rekap skor ada di memori tab dosen, dengan salinan di `localStorage` laptop dosen (`kuislive_session`, disimpan tiap lobi/soal/penilaian). Setelah refresh, layar dosen menawarkan *Lanjutkan sesi*. Bila laptop dosen mati total dan diganti laptop lain, rekap tetap hilang.
- Identitas mahasiswa hanya Nama lengkap + NIM yang diketik sendiri (NIM divalidasi 8-15 digit); NIM yang sama ditolak dari perangkat kedua dalam satu sesi (dosen bisa mengeluarkan entri di lobi), tetapi orang bisa memakai NIM orang lain.
- Mahasiswa yang masuk setelah kuis dimulai tidak bisa memilih kelompok (ikut sebagai individu).
- Login Google dosen memakai `signInWithPopup`; pemblokir pop-up bisa menggagalkannya.
