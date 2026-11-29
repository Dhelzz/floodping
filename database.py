"""
Modul Lapisan Database SQLite (database.py) - FloodPing-Py
Menangani penyimpanan permanen riwayat telemetri sensor, log peringatan banjir,
subscription Web Push browser, serta jejak audit keamanan operator ke floodping.db.
Library utama: sqlite3, datetime, csv, io.
"""

# === BAGIAN 1: IMPORT, KONFIGURASI DB & HELPER WAKTU WIB ===
import sqlite3
import os
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Any, Optional

DB_FILE = "floodping.db"

# Helper zona waktu WIB (UTC+7) agar stempel waktu akurat di server Linux/Railway
WIB = timezone(timedelta(hours=7))

# Fungsi untuk mengembalikan string waktu WIB sekarang (YYYY-MM-DD HH:MM:SS)
def get_wib_now_str() -> str:
    """Mengembalikan string timestamp WIB saat ini: YYYY-MM-DD HH:MM:SS."""
    return datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")


# === BAGIAN 2: KONEKSI & INISIALISASI TABEL SQLITE ===
# Fungsi untuk membuka koneksi ke SQLite dengan format baris bertipe dictionary (Row)
def get_db_connection() -> sqlite3.Connection:
    """Membuka koneksi ke database SQLite floodping.db."""
    conn = sqlite3.connect(DB_FILE, timeout=10.0)
    conn.row_factory = sqlite3.Row
    return conn


# Fungsi untuk membuat seluruh tabel dan indeks database jika belum ada
def init_db() -> None:
    """Menginisialisasi tabel-tabel database SQLite beserta indeks pencariannya."""
    with get_db_connection() as conn:
        cursor = conn.cursor()

        # Tabel riwayat pembacaan sensor telemetri
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS telemetry (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL,
                timestamp DATETIME DEFAULT (datetime('now', '+7 hours')),
                suhu REAL,
                kelembapan REAL,
                hujan_persen REAL,
                hujan_valid INTEGER DEFAULT 1,
                tinggi_air REAL,
                d0 REAL,
                status TEXT NOT NULL
            )
        """)
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_telemetry_device_time ON telemetry(device_id, timestamp DESC)")

        # Tabel catatan transisi status & peringatan darurat banjir
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL,
                timestamp DATETIME DEFAULT (datetime('now', '+7 hours')),
                old_status TEXT,
                new_status TEXT NOT NULL,
                message TEXT,
                acknowledged INTEGER DEFAULT 0,
                acknowledged_at DATETIME
            )
        """)
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_alerts_device_ack ON alerts(device_id, acknowledged)")

        # Tabel daftar perangkat browser yang berlangganan Web Push
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS push_subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                endpoint TEXT UNIQUE NOT NULL,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                created_at DATETIME DEFAULT (datetime('now', '+7 hours')),
                last_active DATETIME DEFAULT (datetime('now', '+7 hours'))
            )
        """)

        # Tabel jejak audit keamanan & aktivitas login operator
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp DATETIME DEFAULT (datetime('now', '+7 hours')),
                username TEXT NOT NULL,
                name TEXT,
                action TEXT NOT NULL,
                detail TEXT,
                ip TEXT
            )
        """)
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(timestamp DESC)")

        conn.commit()
    print("[Database] Initialized SQLite tables successfully.")


# === BAGIAN 3: SIMPAN & AMBIL DATA TELEMETRI ===
# Fungsi untuk menyimpan satu baris data telemetri masuk ke tabel telemetry
def save_telemetry(data: Dict[str, Any]) -> int:
    """Menyimpan satu pembacaan telemetri baru dan mengembalikan ID barisnya."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = data.get("timestamp") or get_wib_now_str()
        cursor.execute("""
            INSERT INTO telemetry (
                device_id, suhu, kelembapan, hujan_persen, hujan_valid, tinggi_air, d0, status, timestamp
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            data.get("device_id", "POS-01"),
            data.get("suhu"),
            data.get("kelembapan"),
            data.get("hujan_persen"),
            1 if data.get("hujan_valid", True) else 0,
            data.get("tinggi_air"),
            data.get("d0", 150.0),
            data.get("status", "AMAN"),
            ts
        ))
        conn.commit()
        return cursor.lastrowid


# === BAGIAN 4: LOG PERINGATAN (ALERTS) & ACKNOWLEDGE ===
# Fungsi untuk mencatat kejadian perubahan status banjir ke tabel alerts
def log_alert(device_id: str, old_status: str, new_status: str, message: str) -> int:
    """Mencatat event perubahan status atau peringatan banjir ke tabel alerts."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = get_wib_now_str()
        cursor.execute("""
            INSERT INTO alerts (
                device_id, old_status, new_status, message, timestamp
            ) VALUES (?, ?, ?, ?, ?)
        """, (device_id, old_status, new_status, message, ts))
        conn.commit()
        return cursor.lastrowid


# Fungsi untuk menandai alert aktif sebagai sudah dikonfirmasi guna mematikan alarm
def acknowledge_active_alerts(device_id: Optional[str] = None) -> int:
    """Menandai peringatan aktif sebagai acknowledged untuk membungkam alarm."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = get_wib_now_str()
        # Jika device_id diisi, konfirmasi hanya untuk pos tersebut; jika kosong, untuk semua pos
        if device_id:
            cursor.execute("""
                UPDATE alerts
                SET acknowledged = 1, acknowledged_at = ?
                WHERE acknowledged = 0 AND device_id = ?
            """, (ts, device_id))
        else:
            cursor.execute("""
                UPDATE alerts
                SET acknowledged = 1, acknowledged_at = ?
                WHERE acknowledged = 0
            """, (ts,))
        conn.commit()
        return cursor.rowcount


# Fungsi untuk mengambil daftar peringatan BAHAYA yang belum dikonfirmasi operator/pengguna
def get_active_unacknowledged_alerts() -> List[Dict[str, Any]]:
    """Mengambil seluruh peringatan BAHAYA yang masih aktif (belum di-acknowledge)."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT * FROM alerts
            WHERE acknowledged = 0 AND new_status = 'BAHAYA'
            ORDER BY id DESC
        """)
        return [dict(row) for row in cursor.fetchall()]


# === BAGIAN 5: KUERI RIWAYAT GRAFIK & LOG ===
# Fungsi untuk mengambil data telemetri paling baru dari setiap pos pantau
def get_latest_telemetry_all_posts() -> Dict[str, Dict[str, Any]]:
    """Mengambil entri telemetri terbaru untuk masing-masing pos terdaftar."""
    result = {}
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT t1.* FROM telemetry t1
            INNER JOIN (
                SELECT device_id, MAX(id) as max_id
                FROM telemetry
                GROUP BY device_id
            ) t2 ON t1.id = t2.max_id
        """)
        for row in cursor.fetchall():
            d = dict(row)
            d["hujan_valid"] = bool(d["hujan_valid"])
            result[d["device_id"]] = d
    return result


# Fungsi untuk mengambil riwayat telemetri satu pos secara urut naik untuk grafik Chart.js
def get_telemetry_history(device_id: str, limit: int = 50) -> List[Dict[str, Any]]:
    """Mengambil data historis telemetri satu pos untuk ditampilkan pada grafik."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT * FROM telemetry
            WHERE device_id = ?
            ORDER BY id DESC
            LIMIT ?
        """, (device_id, limit))
        rows = cursor.fetchall()
        # Balik urutan baris agar kronologis dari waktu terlama ke terbaru
        items = []
        for row in reversed(rows):
            d = dict(row)
            d["hujan_valid"] = bool(d["hujan_valid"])
            items.append(d)
        return items


# Fungsi untuk mengambil daftar log telemetri terbaru dengan filter opsional pos & status
def get_recent_logs(limit: int = 100, device_id: Optional[str] = None, status: Optional[str] = None) -> List[Dict[str, Any]]:
    """Mengambil log telemetri gabungan untuk ditampilkan pada panel tabel Log."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        query = "SELECT * FROM telemetry WHERE 1=1"
        params: List[Any] = []
        # Tambahkan klausa filter SQL dinamis jika parameter device_id atau status dikirim
        if device_id:
            query += " AND device_id = ?"
            params.append(device_id)
        if status:
            query += " AND status = ?"
            params.append(status)
        query += " ORDER BY id DESC LIMIT ?"
        params.append(limit)

        cursor.execute(query, params)
        return [dict(row) for row in cursor.fetchall()]


# Fungsi untuk mengambil riwayat log peringatan dari tabel alerts
def get_alert_logs(limit: int = 50) -> List[Dict[str, Any]]:
    """Mengambil daftar riwayat log peringatan."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (limit,))
        return [dict(row) for row in cursor.fetchall()]


# === BAGIAN 6: MANAJEMEN WEB PUSH SUBSCRIPTION ===
# Fungsi untuk menyimpan atau memperbarui token push notification perangkat pengguna
def save_push_subscription(subscription_info: Dict[str, Any]) -> bool:
    """Menyimpan atau memperbarui data langganan Web Push browser ke database."""
    endpoint = subscription_info.get("endpoint")
    keys = subscription_info.get("keys", {})
    p256dh = keys.get("p256dh")
    auth = keys.get("auth")

    if not endpoint or not p256dh or not auth:
        return False

    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = get_wib_now_str()
        cursor.execute("""
            INSERT INTO push_subscriptions (endpoint, p256dh, auth, last_active)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET
                p256dh = excluded.p256dh,
                auth = excluded.auth,
                last_active = ?
        """, (endpoint, p256dh, auth, ts, ts))
        conn.commit()
    return True


# Fungsi untuk menghapus data langganan push yang sudah tidak valid atau kedaluwarsa
def delete_push_subscription(endpoint: str) -> None:
    """Menghapus langganan Web Push yang sudah kedaluwarsa dari database."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
        conn.commit()


# Fungsi untuk mengambil seluruh endpoint push subscription yang tersimpan untuk broadcast
def get_all_push_subscriptions() -> List[Dict[str, Any]]:
    """Mengembalikan seluruh data langganan Web Push yang tersimpan."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT endpoint, p256dh, auth FROM push_subscriptions")
        rows = cursor.fetchall()
        return [
            {
                "endpoint": row["endpoint"],
                "keys": {
                    "p256dh": row["p256dh"],
                    "auth": row["auth"]
                }
            }
            for row in rows
        ]


# === BAGIAN 7: AUDIT TRAIL OPERATOR & EKSPOR CSV ===
# Fungsi untuk mencatat aktivitas sensitif operator dan kegagalan login ke tabel audit_logs
def save_audit_log(username: str, name: str, action: str, detail: str = "", ip: str = "") -> bool:
    """Menyimpan satu entri catatan audit keamanan operator."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = get_wib_now_str()
        cursor.execute("""
            INSERT INTO audit_logs (username, name, action, detail, ip, timestamp)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (username, name, action, detail, ip, ts))
        conn.commit()
    return True


# Fungsi untuk mengambil daftar log audit terbaru untuk ditampilkan di tab Pengaturan
def get_recent_audit_logs(limit: int = 50) -> List[Dict[str, Any]]:
    """Mengambil catatan jejak audit operator terbaru."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (limit,))
        return [dict(row) for row in cursor.fetchall()]


# Fungsi untuk mengekspor riwayat telemetri dari SQLite menjadi teks berformat CSV
def get_telemetry_csv(limit: int = 10000) -> str:
    """Mengekspor data riwayat telemetri tersimpan dalam format CSV standar."""
    import io
    import csv

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "id", "timestamp", "device_id", "tinggi_air",
        "hujan_persen", "suhu", "kelembapan", "status", "d0"
    ])

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, timestamp, device_id, tinggi_air, hujan_persen, suhu, kelembapan, status, d0
            FROM telemetry
            ORDER BY id DESC
            LIMIT ?
        """, (limit,))
        # Tulis setiap baris hasil kueri SQLite ke buffer CSV dengan format angka 1 desimal
        for row in cursor.fetchall():
            writer.writerow([
                row["id"],
                row["timestamp"],
                row["device_id"],
                f"{row['tinggi_air']:.1f}" if row["tinggi_air"] is not None else "0.0",
                f"{row['hujan_persen']:.1f}" if row["hujan_persen"] is not None else "0.0",
                f"{row['suhu']:.1f}" if row["suhu"] is not None else "0.0",
                f"{row['kelembapan']:.1f}" if row["kelembapan"] is not None else "0.0",
                row["status"],
                f"{row['d0']:.1f}" if row["d0"] is not None else "150.0"
            ])

    return output.getvalue()
