"""
SQLite Database Layer for FloodPing-Py
Handles persistence of telemetry, alerts, and push notification subscriptions.
"""

import sqlite3
import os
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Any, Optional

DB_FILE = "floodping.db"

# WIB Timezone (UTC+7) Helper for Railway Linux Server
WIB = timezone(timedelta(hours=7))

def get_wib_now_str() -> str:
    """Return current WIB timestamp string: YYYY-MM-DD HH:MM:SS."""
    return datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_FILE, timeout=10.0)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Initialize database tables with indexes."""
    with get_db_connection() as conn:
        cursor = conn.cursor()

        # Telemetry history table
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

        # State transitions & emergency alert events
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

        # Web Push Subscriptions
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

        # Security & Operator Audit Trail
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


def save_telemetry(data: Dict[str, Any]) -> int:
    """Save incoming telemetry reading and return inserted ID."""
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


def log_alert(device_id: str, old_status: str, new_status: str, message: str) -> int:
    """Log an alert or state change event."""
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


def acknowledge_active_alerts(device_id: Optional[str] = None) -> int:
    """Mark active alerts as acknowledged to silence alarms."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = get_wib_now_str()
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


def get_active_unacknowledged_alerts() -> List[Dict[str, Any]]:
    """Return all active BAHAYA or unacknowledged alerts."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT * FROM alerts
            WHERE acknowledged = 0 AND new_status = 'BAHAYA'
            ORDER BY id DESC
        """)
        return [dict(row) for row in cursor.fetchall()]


def get_latest_telemetry_all_posts() -> Dict[str, Dict[str, Any]]:
    """Get the most recent telemetry entry for each known post."""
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


def get_telemetry_history(device_id: str, limit: int = 50) -> List[Dict[str, Any]]:
    """Get historical telemetry records for charts and inspection."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT * FROM telemetry
            WHERE device_id = ?
            ORDER BY id DESC
            LIMIT ?
        """, (device_id, limit))
        rows = cursor.fetchall()
        # Return in ascending order for charting
        items = []
        for row in reversed(rows):
            d = dict(row)
            d["hujan_valid"] = bool(d["hujan_valid"])
            items.append(d)
        return items


def get_recent_logs(limit: int = 100, device_id: Optional[str] = None, status: Optional[str] = None) -> List[Dict[str, Any]]:
    """Get combined logs for the Log panel."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        query = "SELECT * FROM telemetry WHERE 1=1"
        params: List[Any] = []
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


def get_alert_logs(limit: int = 50) -> List[Dict[str, Any]]:
    """Get alert history logs."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (limit,))
        return [dict(row) for row in cursor.fetchall()]


def save_push_subscription(subscription_info: Dict[str, Any]) -> bool:
    """Save or update browser push subscription."""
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


def delete_push_subscription(endpoint: str) -> None:
    """Remove invalid or unsubscribed push subscription."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
        conn.commit()


def get_all_push_subscriptions() -> List[Dict[str, Any]]:
    """Return all stored push subscriptions."""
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


def save_audit_log(username: str, name: str, action: str, detail: str = "", ip: str = "") -> bool:
    """Save an operator or security audit log entry."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        ts = get_wib_now_str()
        cursor.execute("""
            INSERT INTO audit_logs (username, name, action, detail, ip, timestamp)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (username, name, action, detail, ip, ts))
        conn.commit()
    return True


def get_recent_audit_logs(limit: int = 50) -> List[Dict[str, Any]]:
    """Retrieve recent operator audit trail records."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (limit,))
        return [dict(row) for row in cursor.fetchall()]


def get_telemetry_csv(limit: int = 10000) -> str:
    """Export stored telemetry logs in CSV format."""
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
