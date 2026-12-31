# Uji otomatis

Skenario ujung-ke-ujung di mode demo (`?demo=1`, tanpa Firebase). Skrip menjalankan server statis sendiri di port acak, membuka satu tab dosen dan beberapa tab mahasiswa dengan Playwright, dan memakai data fiktif yang dibuat di folder sementara.

```bash
npm i -D playwright && npx playwright install chromium   # sekali saja
node tests/e2e.mjs
```

Cakupan: parser soal (kolom waktu, jenis campuran), peringatan mutu, pencocokan rekap; kuis individu (waktu per soal, CSV hasil, analisis butir); mode kelompok, NIM ganda/berhuruf, ubah/keluar/dikeluarkan di lobi; pemulihan sesi, acak, tanpa NIM; tab mata kuliah, impor/urut/gabung/pisah rekap, cadangan, hapus massal, pulihkan; isi file nilai SIAKAD (file tiruan dibuat dengan `python3` + `openpyxl`; bagian ini dilewati bila tidak tersedia).

`node tests/i18n.mjs` menguji antarmuka dwibahasa: kelengkapan kamus `en.js`, Indonesia tetap bawaan, kuis live dan tugas dalam bahasa Inggris tanpa sisa teks Indonesia, serta impor CSV lintas bahasa.

Agar lebih cepat, bagian `e2e.mjs` bisa dijalankan paralel: `BAGIAN=1,2,3 node tests/e2e.mjs` (tanpa `BAGIAN` = semua).

Jalankan keduanya sebelum setiap push ke `main`. Keluaran diakhiri `N lulus, 0 gagal`; kode keluar 1 bila ada yang gagal.

## Uji rules

`node tests/rules.mjs` menjalankan `database.rules.json` di emulator Realtime Database resmi (butuh Java) dan mencoba akses yang boleh maupun curang, terutama penguncian BENAR/SALAH pada soal B/S + alasan. Mode demo tidak memeriksa rules, jadi uji ini wajib bila rules berubah. Unduh emulator sekali saja:

```bash
mkdir -p ~/.cache/firebase/emulators && curl -o ~/.cache/firebase/emulators/firebase-database-emulator-v4.11.2.jar https://storage.googleapis.com/firebase-preview-drop/emulator/firebase-database-emulator-v4.11.2.jar
```

Lokasi lain: `EMULATOR_JAR=/lokasi/berkas.jar node tests/rules.mjs`.

## Uji koneksi HP

`node tests/koneksi.mjs` membuka layar mahasiswa dengan SDK Firebase asli, rules asli di emulator, dan koneksi yang dimacetkan diam-diam. Memeriksa bahwa jawaban teman sekelompok tidak mengunci HP lain, langkah 1 yang terlewat dan waktu habis dijelaskan di layar, muat ulang setelah menjawab, serta penyambungan ulang otomatis. Butuh berkas emulator di atas dan SDK dari npm:

```bash
npm i --prefix /tmp/fb firebase@10.12.2
FIREBASE_DIR=/tmp/fb/node_modules/firebase node tests/koneksi.mjs
```
