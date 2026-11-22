"""
Serial Reader Worker for FloodPing-Py
Provides optional USB Serial backup communication for ESP32-C3
Reads JSON lines and pushes them to the telemetry ingest pipeline.
"""

import asyncio
import json
import logging
from typing import List, Dict, Any, Optional, Callable
import serial.tools.list_ports

logger = logging.getLogger("FloodPing.Serial")


def list_serial_ports() -> List[Dict[str, str]]:
    """List all available COM/serial ports on the system."""
    ports = serial.tools.list_ports.comports()
    result = []
    for p in ports:
        result.append({
            "port": p.device,
            "description": p.description,
            "hwid": p.hwid
        })
    return result


class SerialWorker:
    def __init__(self, port: str = "COM3", baudrate: int = 115200, on_data: Optional[Callable] = None):
        self.port = port
        self.baudrate = baudrate
        self.on_data = on_data
        self.running = False
        self._task: Optional[asyncio.Task] = None
        self.connected = False
        self.last_error = ""

    def start(self):
        if not self.running:
            self.running = True
            self._task = asyncio.create_task(self._read_loop())
            logger.info(f"[Serial] Started worker on {self.port} at {self.baudrate} baud")

    def stop(self):
        self.running = False
        self.connected = False
        if self._task:
            self._task.cancel()
            self._task = None
        logger.info("[Serial] Stopped serial worker")

    async def _read_loop(self):
        import serial
        while self.running:
            ser = None
            try:
                # Open serial port
                ser = serial.Serial(self.port, self.baudrate, timeout=1.0)
                self.connected = True
                self.last_error = ""
                logger.info(f"[Serial] Connected to {self.port}")

                loop = asyncio.get_running_loop()
                while self.running:
                    # Non-blocking read line via executor
                    line = await loop.run_in_executor(None, ser.readline)
                    if line:
                        decoded = line.decode("utf-8", errors="ignore").strip()
                        if decoded.startswith("{") and decoded.endswith("}"):
                            try:
                                payload = json.loads(decoded)
                                if self.on_data:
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
                self.connected = False
                self.last_error = str(e)
                logger.debug(f"[Serial] Waiting for connection on {self.port}: {e}")
                await asyncio.sleep(4.0)
            finally:
                if ser and ser.is_open:
                    try:
                        ser.close()
                    except Exception:
                        pass
                self.connected = False
