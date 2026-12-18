# Uji otomatis

Skenario ujung-ke-ujung di mode demo (`?demo=1`, tanpa Firebase). Skrip menjalankan server statis sendiri di port acak, membuka satu tab dosen dan beberapa tab mahasiswa dengan Playwright, dan memakai data fiktif yang dibuat di folder sementara.

```bash
npm i -D playwright && npx playwright install chromium   # sekali saja
node tests/e2e.mjs
```

Cakupan: parser soal (kolom waktu, jenis campuran), peringatan mutu, pencocokan rekap; kuis individu (waktu per soal, CSV hasil, analisis butir); mode kelompok, NIM ganda/berhuruf, ubah/keluar/dikeluarkan di lobi; pemulihan sesi, acak, tanpa NIM; tab mata kuliah, impor/urut/gabung/pisah rekap, cadangan, hapus massal, pulihkan; isi file nilai SIAKAD (file tiruan dibuat dengan `python3` + `openpyxl`; bagian ini dilewati bila tidak tersedia).

Jalankan sebelum setiap push ke `main`. Keluaran diakhiri `N lulus, 0 gagal`; kode keluar 1 bila ada yang gagal.
