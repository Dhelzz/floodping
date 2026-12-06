# FloodPing-Py
**Sistem Telemetri & Peringatan Dini Banjir Berbasis IoT (Self-Hosted)**

FloodPing-Py adalah platform pemantauan telemetri ketinggian air dan deteksi curah hujan terdesentralisasi yang dirancang untuk mitigasi bencana banjir secara real-time. Dibangun menggunakan arsitektur modern **FastAPI + Uvicorn** pada sisi backend dan antarmuka **Progressive Web App (PWA)** dengan Tailwind CSS, Chart.js, Lucide Icons, serta WebSockets (`/ws`) pada sisi frontend.

Sistem ini beroperasi 100% mandiri (*self-hosted*) tanpa ketergantungan pada layanan cloud pihak ketiga seperti Blynk, Thinger.io, atau bot perpesanan komersial.

---

## Arsitektur Multi-Pos

FloodPing-Py mendukung pemantauan multi-stasiun secara simultan dengan pembagian peran pos yang fleksibel:

- **Node Hardware (ESP32-C3):**
  Stasiun pemantauan fisik yang terpasang di lapangan (misalnya di jembatan atau pintu air utama). Mengirimkan telemetri sensor (ultrasonik jarak, sensor hujan, dan sensor suhu/kelembapan DHT) melalui protokol HTTP POST terenkripsi API key atau cadangan koneksi USB Serial.
- **Node Simulasi (Testing & Evaluasi):**
  Stasiun pemantauan sintetis yang berjalan di dalam *asynchronous event-loop* server untuk keperluan kalibrasi, pengujian beban jaringan, dan simulasi penanganan bencana dengan fluktuasi data realistis.
- **Simulator & Pengujian Terpusat:**
  Tersedia panel kendali khusus di dalam menu Pengaturan untuk menguji respons sistem pada kondisi **AMAN**, **SIAGA**, **WASPADA**, dan **BAHAYA** per stasiun secara instan.

---

## Fitur Utama

### 1. Deteksi Status Konektivitas & Proteksi Data Usang (15 Detik)
- **Monitoring Heartbeat Aktif:** Setiap stasiun dipantau status koneksinya. Stasiun berstatus `ONLINE` bila paket telemetri diterima dalam rentang 15 detik terakhir.
- **Zero-Out Otomatis:** Apabila stasiun perangkat keras terputus (`OFFLINE`), nilai pembacaan sensor pada dashboard otomatis diatur ke `0.0 cm`, `0%`, `0.0°C`, `0%` dengan status `OFFLINE` dan keterangan ultrasonik `Standby / Mati` guna mencegah interpretasi keliru dari data lama yang tertinggal di database.

### 2. Audio Sirene Web Audio API & Overlay Darurat
- **Sintesis Suara Mandiri:** Menggunakan Web Audio API untuk menghasilkan sirine darurat dwi-nada (*dual-tone civil defense siren*) dengan kompresor dinamika tanpa memerlukan aset berkas audio eksternal.
- **Peringatan Berjenjang:**
  - Status `SIAGA` & `WASPADA`: Membunyikan *warning chime* 2-nada.
  - Status `BAHAYA`: Mengaktifkan sirene darurat berkelanjutan disertai pola getar haptik (*vibration pattern*) pada perangkat mobile.
- **Auto-Unlock AudioContext:** Sistem secara otomatis mengaktifkan konteks audio pada sentuhan pertama pengguna agar pemutaran suara peringatan tidak diblokir oleh kebijakan *autoplay* peramban mobile.
- **Overlay Darurat Layar Penuh:** Antarmuka peringatan darurat bergaya panggilan prioritas tinggi yang memuat identitas pos terdampak, ketinggian air terkini, intensitas hujan, waktu kejadian, serta tombol henti alarm.

### 3. Notifikasi Web Push PWA (Lock-Screen Alert)
- Berbasis standar VAPID Keys dan Service Worker PWA.
- Pengguna dapat menerima notifikasi langsung di layar kunci (*lock screen*) ponsel atau desktop saat terjadi transisi status darurat.
- Pada kondisi `BAHAYA`, notifikasi darurat dipancarkan berulang secara otomatis di latar belakang hingga insiden dikonfirmasi oleh petugas.

### 4. Panel Pengaturan Terstruktur (4 Sub-Tab)
Pengaturan sistem diorganisir ke dalam sub-tab terpadu untuk kemudahan operasional:
1. **Umum & Notifikasi:** Pengaktifan Web Push Notification dan kalibrasi ambang batas (*Siaga Hujan, Waspada, Bahaya, dan Tinggi Sensor d0*).
2. **Manajemen Pos:** Tambah/hapus pos pemantauan, pengalihan peran (Hardware / Simulasi), serta konfigurasi nilai dasar (*baseline*) stasiun simulasi.
3. **Simulator & Uji Alarm:** Pengujian skenario darurat per pos dan tombol uji coba suara sirene serta push notification.
4. **Perangkat & API:** Informasi `X-API-Key`, manajemen port cadangan USB Serial, serta panduan kode *firmware* ESP32-C3.

### 5. Telemetri Real-Time & Visualisasi Data
- Streaming data dua arah menggunakan WebSocket (`/ws`) dengan pembaruan setiap 3 detik tanpa perlu memuat ulang halaman (*zero-reload*).
- Grafik riwayat ketinggian air interaktif berbasis Chart.js yang dilengkapi indikator garis batas bahaya visual.
- Integrasi data cuaca lokal (suhu, kelembapan, dan kondisi cuaca) secara berkala melalui Open-Meteo API.

### 6. Keamanan & Penyimpanan Data
- Otentikasi pengiriman data telemetri dari mikrokontroler menggunakan *header* `X-API-Key` yang dihasilkan secara unik pada berkas konfigurasi.
- Penyimpanan lokal berbasis SQLite (`telemetry`, `alerts`, `push_subscriptions`) yang dioptimalkan dengan indeks basis data untuk kueri riwayat yang cepat.

---

## Panduan Instalasi & Menjalankan Lokal

### Prasyarat
- Python versi 3.10 atau yang lebih baru
- Pip (Python Package Manager)

### Langkah Instalasi
1. **Kloning Repositori:**
   ```bash
   git clone https://github.com/Dhelzz/floodping.git
   cd floodping
   ```

2. **Buat dan Aktifkan Virtual Environment (Disarankan):**
   ```bash
   # Windows
   python -m venv venv
   .\venv\Scripts\activate

   # Linux / macOS
   python3 -m venv venv
   source venv/bin/activate
   ```

3. **Pasang Dependensi:**
   ```bash
   pip install -r requirements.txt
   ```

4. **Jalankan Aplikasi:**
   ```bash
   uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   ```

5. **Akses Antarmuka Web:**
   Buka peramban dan kunjungi `http://localhost:8000`. Untuk perangkat mobile yang berada dalam satu jaringan WiFi lokal, akses melalui alamat IP host (contoh: `http://192.168.1.100:8000`).

---

## Panduan Deployment ke Cloud (Railway)

Aplikasi ini siap digunakan langsung di platform cloud seperti **Railway**:

1. Buat proyek baru di [Railway.app](https://railway.app/) dan pilih opsi **Deploy from GitHub repo**.
2. Hubungkan repositori `Dhelzz/floodping`.
3. Pada tab **Settings** di Railway, konfigurasikan **Start Command**:
   ```bash
   uvicorn main:app --host 0.0.0.0 --port $PORT
   ```
4. Railway akan otomatis menyediakan variabel lingkungan `$PORT` dan mengarahkan lalu lintas publik ke aplikasi.
5. Konfigurasi awal (`config.json`) dan basis data SQLite akan dibuat secara otomatis saat aplikasi pertama kali dijalankan di container.

---

## Format Ingesti Telemetri (REST API)

Mikrokontroler atau perangkat edge mengirimkan payload JSON ke endpoint berikut:

- **Endpoint:** `POST /api/v1/telemetry`
- **Header:**
  - `Content-Type: application/json`
  - `X-API-Key: <KUNCI_API_DARI_CONFIG>`
- **Payload:**
  ```json
  {
    "device_id": "POS-01",
    "suhu": 28.5,
    "kelembapan": 78.0,
    "hujan_persen": 65.0,
    "hujan_valid": true,
    "tinggi_air": 42.5,
    "d0": 150.0,
    "status": "WASPADA"
  }
  ```

---

## Konfigurasi Firmware ESP32-C3

Contoh kode *firmware* Arduino IDE tersedia pada berkas [esp32_firmware/esp32_c3_floodping.ino](file:///c:/FloodPing-Py/esp32_firmware/esp32_c3_floodping.ino). 

Langkah pemasangan:
1. Buka berkas `.ino` di Arduino IDE.
2. Pasang library yang diperlukan: `DHT sensor library`, `Adafruit Unified Sensor`, dan `ArduinoJson`.
3. Sesuaikan konfigurasi `WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_HOST`, dan `API_KEY` sesuai dengan server Anda.
4. Pilih board **ESP32C3 Dev Module** dan lakukan proses upload (*flash*).

---

## Lisensi

Proyek ini dikembangkan oleh fadhel secara terbuka untuk keperluan pemantauan lingkungan, penelitian akademik, dan sistem proteksi dini masyarakat terhadap risiko bencana banjir. Dan tidak untuk di perjual belikan.
