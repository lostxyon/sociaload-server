# SociaLoad versi server — deploy gratis di Render

Ini versi website **pakai server** (bukan yang statis di sociaload.my.id).
Bedanya: analisis link dan download file jalan di server, bukan di browser
pengunjung. Isi paket:

- `server.js` — server Node.js, tanpa dependency (jalan langsung)
- `server.ts` — source-nya, kalau mau diubah
- `public/` — tampilan websitenya
- `render.yaml` — konfigurasi Render, biar deploy-nya sekali klik
- `package.json`

Sudah dites lokal 12 Des 2026: halaman utama jalan, analisis TikTok
berhasil sampai dapat file videonya. Instagram Reels dari jaringan tes
tetap diblokir Instagram — lihat catatan jujur di bawah.

## Cara deploy (gratis)

1. Buat repo GitHub baru, mis. `lostxyon/sociaload-server`, upload semua isi
   folder ini ke branch `main`.
2. Buka https://render.com, daftar/login pakai akun GitHub.
3. **New → Blueprint**, pilih repo `sociaload-server`. Render membaca
   `render.yaml` sendiri, lalu **Apply**.
   (Kalau tidak mau Blueprint: **New → Web Service**, pilih repo, Runtime
   Node, Build Command kosongkan/`echo ok`, Start Command `node server.js`,
   plan **Free**.)
4. Tunggu deploy selesai (±1–2 menit), dapat alamat
   `https://sociaload-server-xxxx.onrender.com`. Buka dan tes tiap platform.
5. Kalau mau pakai domain sendiri nanti: di Render **Settings → Custom
   Domains**, tambahkan domain/subdomain, lalu ikuti record DNS yang
   ditunjukkan Render. Jangan ganggu record `@` sociaload.my.id yang
   sekarang mengarah ke GitHub Pages, kecuali memang mau memindahkan
   website utamanya ke server ini.

## Catatan jujur soal Instagram

- Server gratis Render **tidur setelah ±15 menit** tidak dipakai; pengunjung
  pertama menunggu ±1 menit sampai bangun.
- Instagram memblokir berdasarkan **jaringan/IP server**, bukan gratis atau
  berbayarnya. IP Render beda dari IP Muse, jadi ada peluang Reels bisa —
  tapi **tidak dijamin**. SaveFrom bisa karena mereka terus mengganti jalur
  dan IP tiap diblokir; itu biaya dan kerja terus-menerus.
- Kalau di Render Reels tetap gagal, yang pasti bisa tetap aplikasi Android
  SociaLoad, karena download-nya jalan dari HP pengguna.
- Riwayat download di versi ini tersimpan di memori server; hilang tiap
  server restart/tidur. File yang sudah terdownload ke HP pengguna aman.

## Jalan lokal (opsional)

Butuh Node.js 18+. Di folder ini: `node server.js`, lalu buka
http://localhost:3000.
