"""
Modul Pembaca Serial USB (serial_reader.py) - FloodPing-Py
Menyediakan jalur komunikasi cadangan melalui kabel USB Serial dari mikrokontroler ESP32-C3,
membaca data JSON per baris, lalu meneruskannya ke pipeline pemrosesan telemetri.
Library utama: asyncio, json, logging, pyserial (serial.tools.list_ports).
"""

# === BAGIAN 1: IMPORT & INISIALISASI LOGGER ===
import asyncio
import json
import logging
from typing import List, Dict, Any, Optional, Callable
import serial.tools.list_ports

logger = logging.getLogger("FloodPing.Serial")


# === BAGIAN 2: DETEKSI PORT SERIAL ===
# Fungsi untuk mendeteksi dan mendaftar semua port COM/USB Serial yang terhubung ke komputer
def list_serial_ports() -> List[Dict[str, str]]:
    """Mengambil daftar semua port COM/serial yang tersedia pada sistem."""
    ports = serial.tools.list_ports.comports()
    result = []
    # Ulangi setiap perangkat serial yang ditemukan untuk disusun menjadi list dictionary
    for p in ports:
        result.append({
            "port": p.device,
            "description": p.description,
            "hwid": p.hwid
        })
    return result


# === BAGIAN 3: WORKER PEMBACA DATA SERIAL ASINKRON ===
# Kelas pekerja latar belakang yang menjaga koneksi port serial dan membaca payload JSON
class SerialWorker:
    # Fungsi konstruktor untuk menginisialisasi konfigurasi port, baudrate, dan fungsi callback data
    def __init__(self, port: str = "COM3", baudrate: int = 115200, on_data: Optional[Callable] = None):
        self.port = port
        self.baudrate = baudrate
        self.on_data = on_data
        self.running = False
        self._task: Optional[asyncio.Task] = None
        self.connected = False
        self.last_error = ""

    # Fungsi untuk menjalankan task pembaca serial secara asinkron di background
    def start(self):
        if not self.running:
            self.running = True
            self._task = asyncio.create_task(self._read_loop())
            logger.info(f"[Serial] Started worker on {self.port} at {self.baudrate} baud")

    # Fungsi untuk menghentikan pembacaan port serial dan membatalkan task latar belakang
    def stop(self):
        self.running = False
        self.connected = False
        if self._task:
            self._task.cancel()
            self._task = None
        logger.info("[Serial] Stopped serial worker")

    # Loop utama asinkron untuk membuka port serial dan membaca baris JSON dari ESP32-C3
    async def _read_loop(self):
        import serial
        # Terus mencoba menghubungkan dan membaca selama status worker masih aktif
        while self.running:
            ser = None
            try:
                # Buka koneksi port serial sesuai konfigurasi port dan baudrate
                ser = serial.Serial(self.port, self.baudrate, timeout=1.0)
                self.connected = True
                self.last_error = ""
                logger.info(f"[Serial] Connected to {self.port}")

                loop = asyncio.get_running_loop()
                # Baca baris data serial berulang kali tanpa memblokir event loop utama
                while self.running:
                    # Jalankan operasi blocking readline() di thread executor terpisah
                    line = await loop.run_in_executor(None, ser.readline)
                    if line:
                        decoded = line.decode("utf-8", errors="ignore").strip()
                        # Validasi sederhana bahwa baris yang diterima berbentuk objek JSON utuh
                        if decoded.startswith("{") and decoded.endswith("}"):
                            try:
                                payload = json.loads(decoded)
                                if self.on_data:
                                    # Panggil callback secara await jika coroutine, atau panggil langsung jika fungsi biasa
                                    if asyncio.iscoroutinefunction(self.on_data):
                                        await self.on_data(payload, "SERIAL")
                                    else:
                                        self.on_data(payload, "SERIAL")
                            except json.JSONDecodeError:
                                pass
                    await asyncio.sleep(0.05)

            except asyncio.CancelledError:
                break
            except Exception as e:
                # Jika kabel tercabut atau port gagal dibuka, tunggu 4 detik sebelum mencoba ulang
                self.connected = False
                self.last_error = str(e)
                logger.debug(f"[Serial] Waiting for connection on {self.port}: {e}")
                await asyncio.sleep(4.0)
            finally:
                # Pastikan port serial ditutup rapi setiap kali keluar dari blok try
                if ser and ser.is_open:
                    try:
                        ser.close()
                    except Exception:
                        pass
                self.connected = False
