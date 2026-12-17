# Kuis Live

Kuis langsung di kelas, mirip Kahoot. Soal hanya tampil di layar proyektor, sedangkan HP mahasiswa hanya menampilkan tombol jawaban. Ada timer per soal, poin berdasarkan kecepatan, pacuan kuda 10 besar, peringkat langsung, dan hasil bisa diunduh sebagai CSV.

Aplikasi ini berjalan di **GitHub Pages** dengan **Firebase Realtime Database** (paket Spark, gratis). Paket Spark dibatasi 100 koneksi serentak, jadi cukup untuk satu kelas sampai sekitar 90 mahasiswa.

## Isi folder

| File | Fungsi |
|---|---|
| `host.html`, `host.js` | Layar dosen (dibuka di laptop yang tersambung ke proyektor) |
| `index.html`, `player.js` | Layar mahasiswa (dibuka di HP lewat QR atau PIN) |
| `db.js`, `common.js`, `style.css` | Kode bersama |
| `config.js` | **Diisi** dengan konfigurasi Firebase Anda |
| `database.rules.json` | Aturan keamanan database; disalin ke Firebase Console |

File soal **tidak** ada di repo. File itu disimpan di laptop dosen dan dimuat saat sesi dimulai. `.gitignore` sudah memblokir file `*.csv`, `*.xlsx`, `soal*`, dan `hasil*`.

## Coba dulu tanpa Firebase (mode demo)

1. Buka folder ini di VS Code, lalu jalankan *Live Server*. Cara lain: di terminal folder ini, jalankan `python -m http.server 8000`.
2. Buka `http://localhost:8000/host.html?demo=1`, muat `soal-bab7-benar-salah.csv` (folder `soal-dosen-jangan-diunggah`), lalu klik **Buat sesi**.
3. Buka beberapa tab `http://localhost:8000/index.html?demo=1` di browser yang sama, lalu masuk dengan PIN yang tampil.

Mode demo hanya menghubungkan tab-tab di satu browser. Tab dosen harus tetap terbuka.

## Pemasangan (sekali saja, sekitar 15 menit)

### A. Firebase
1. Buka https://console.firebase.google.com, lalu **Add project** (Google Analytics tidak perlu).
2. **Build > Realtime Database > Create database**. Pilih lokasi **Singapore (asia-southeast1)** dan mode **locked**.
3. Di tab **Rules**, hapus isinya, tempel seluruh isi `database.rules.json`, lalu **Publish**.
4. **Build > Authentication > Get started > Sign-in method**: aktifkan **Anonymous** (untuk mahasiswa) dan **Google** (untuk bank soal dosen).
5. **Authentication > Settings > Authorized domains > Add domain**, lalu isi `USERNAME.github.io` (ganti dengan username GitHub Anda).
6. **Project settings (ikon roda) > General > Your apps > ikon `</>` (Web)**. Daftarkan aplikasi (Firebase Hosting tidak perlu), lalu salin objek `firebaseConfig` ke `config.js`. Pastikan `databaseURL` ikut tersalin.

Nilai `apiKey` di `config.js` memang boleh publik. Yang melindungi data adalah *rules* pada langkah 3.

### B. GitHub Pages
1. Buat repo baru, misalnya `kuis-live`, lalu unggah semua file di folder ini kecuali file soal.
2. **Settings > Pages > Source: Deploy from a branch > main / root > Save**.
3. Setelah 1–2 menit, aplikasi bisa diakses di:
   - Layar dosen: `https://USERNAME.github.io/kuis-live/host.html`
   - Mahasiswa: cukup memindai QR di layar dosen.

## Bank soal

Klik **Masuk dengan Google** di layar dosen. Setelah masuk:
- **+ Kuis baru**: tulis atau tempel soal, lalu klik **Simpan ke bank**.
- **Impor file CSV**: pilih satu atau beberapa file sekaligus. Tiap file menjadi satu kuis, dengan judul dari nama file (bisa diganti lewat **Edit**).
- **Mainkan / Edit / Hapus** pada setiap kuis.

Bank soal tersimpan di Firebase sebagai **satu bank bersama** untuk akun dosen yang diizinkan, sehingga bisa dipakai dari laptop mana pun tanpa membawa file.

## Pengaturan sesi

Di atas daftar bank soal ada dua pengaturan yang berlaku untuk kuis yang dimainkan berikutnya (diingat oleh browser):
- **Waktu per soal**: 5, 10, 15 (bawaan), 20, atau 30 detik.
- **Tampilkan soal di HP mahasiswa** (bawaan: aktif). Bila dimatikan, HP hanya menampilkan tombol warna dan soal hanya terlihat di proyektor. Pilihan ini lebih tahan terhadap mahasiswa yang menyalin soal ke AI.

## Pembatasan akses dosen

Layar dosen (membuat sesi dan membuka bank soal) hanya bisa dipakai oleh email yang tercantum di *rules* Firebase. Mahasiswa tetap bisa bergabung dengan PIN tanpa login.

Di `database.rules.json` dalam repo ini, email ditulis sebagai `EMAIL_DOSEN_1` dan `EMAIL_DOSEN_2` agar tidak terpublikasi. Versi yang terpasang di Firebase Console berisi email sebenarnya. Untuk menambah atau mengganti email, ubah langsung di **Realtime Database > Rules** pada Firebase Console, lalu klik **Publish**.

## Menjalankan kuis di kelas

1. Buka `host.html` di laptop proyektor, lalu klik **Mainkan** pada kuis di bank soal (atau tempel soal lalu klik **Mainkan sekarang**).
2. Mahasiswa memindai QR, lalu mengisi **Nama / NIM**.
3. Klik **Mulai kuis**. Setiap soal berlanjut otomatis ke layar jawaban saat waktu habis atau saat semua mahasiswa sudah menjawab.
4. Alurnya: **Lihat pacuan**, lalu **Soal berikutnya**, sampai muncul hasil akhir.
5. Klik **Unduh hasil (CSV)**. Isinya peringkat, skor, jumlah benar, nilai 0–100, dan benar/salah per soal.
6. Klik **Tutup sesi & hapus data online** agar data mahasiswa tidak tertinggal di Firebase.

Jangan me-*refresh* tab dosen selama kuis berjalan, karena rekap skor disimpan di tab itu. Mahasiswa yang HP-nya ter-*refresh* bisa masuk lagi dengan PIN yang sama tanpa kehilangan skor.

## Format file soal

Simpan sebagai CSV dengan pemisah titik koma (`;`), atau salin-tempel langsung dari Excel (pemisah tab). Baris yang diawali `#` diabaikan.

**Benar/Salah:** `pernyataan ; B atau S ; penjelasan (opsional)`

```
Fungsi hash mengenkripsi isi transaksi.;S;Hash menjaga integritas, bukan mengenkripsi (7.3).
```

**Pilihan ganda (2–4 opsi):** `soal ; opsi A ; opsi B ; opsi C ; opsi D ; kunci A-D ; penjelasan`

Teks yang mengandung `;` harus diapit tanda kutip ganda.

## Penilaian

- Jawaban benar mendapat 1000 poin bila dijawab seketika, turun linear sampai 500 poin di detik terakhir. Jawaban salah atau tidak menjawab mendapat 0.
- Bila skor sama, peringkat ditentukan oleh jumlah benar, lalu total waktu menjawab.
- Kolom **Nilai 0–100** hanya menghitung jumlah benar (tanpa unsur kecepatan). Pakai kolom ini untuk nilai akademik.

## Keamanan yang sudah diterapkan

- Kunci jawaban tidak pernah dikirim ke HP mahasiswa maupun ke database. Penilaian dilakukan di laptop dosen.
- Setiap mahasiswa hanya bisa menjawab satu kali per soal, hanya saat soal aktif, dan hanya dalam batas waktu (+1 detik toleransi jaringan). Waktu dicatat oleh server Firebase, bukan oleh HP.
- Mahasiswa tidak bisa membaca jawaban mahasiswa lain, mengubah skor, atau mengubah status kuis.
