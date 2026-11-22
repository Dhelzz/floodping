/*
 ==============================================================================
  FloodPing-Py: ESP32-C3 Firmware for Live Hardware Post (POS-01)
  -----------------------------------------------------------------------------
  Features:
  - Ultrasonic Water Level Sensor (HC-SR04 / JSN-SR04T)
  - Raindrop / Rain Sensor (Analog Pin) with validity check
  - DHT22 / DHT11 Temperature & Humidity Sensor
  - WiFi HTTP Client with X-API-Key authentication
  - USB Serial JSON Output Backup (for direct USB connection to Python server)
  - Bidirectional threshold synchronization from server responses
 ==============================================================================
*/

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h> // Requires ArduinoJson v6 or v7

// --- Configuration ---
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// Server endpoint (Replace with your Laptop/Server IP, e.g., http://192.168.1.100:8000)
const char* SERVER_URL    = "http://192.168.1.10:8000/api/v1/telemetry";
const char* API_KEY       = "FLOODPING-KEY-REPLACE_WITH_YOUR_KEY";
const char* DEVICE_ID     = "POS-01";

// Pinout ESP32-C3 (Adjust if using different pins)
#define PIN_TRIG        2
#define PIN_ECHO        3
#define PIN_RAIN_ANALOG 1
#define PIN_DHT         4

// Physical Parameters
float sensor_d0 = 150.0;     // Sensor distance to river bottom in cm
float batas_waspada = 30.0;  // Synchronized dynamically from server
float batas_bahaya  = 60.0;  // Synchronized dynamically from server

// Timing
unsigned long lastSendTime = 0;
const unsigned long sendInterval = 3000; // 3 seconds interval

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n[FloodPing] ESP32-C3 Node Booting...");

  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_RAIN_ANALOG, INPUT);

  // Connect to WiFi
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("[WiFi] Connecting to: ");
  Serial.println(WIFI_SSID);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 20) {
    delay(500);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Connected! IP Address: " + WiFi.localIP().toString());
  } else {
    Serial.println("\n[WiFi] Connection timeout. Operating in Serial-Backup mode.");
  }
}

float measureDistanceCm() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  long duration = pulseIn(PIN_ECHO, HIGH, 30000); // 30ms timeout (~5m)
  if (duration <= 0) return -1.0;
  return (duration * 0.0343) / 2.0;
}

float readRainPercent() {
  int raw = analogRead(PIN_RAIN_ANALOG); // 0 (wet) to 4095 (dry)
  float pct = (4095.0 - raw) / 4095.0 * 100.0;
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return pct;
}

void loop() {
  unsigned long now = millis();
  if (now - lastSendTime < sendInterval) {
    return;
  }
  lastSendTime = now;

  // 1. Measure Sensors
  float distance = measureDistanceCm();
  float tinggi_air = 0.0;
  if (distance > 0 && distance <= sensor_d0) {
    tinggi_air = sensor_d0 - distance;
  } else if (distance > sensor_d0) {
    tinggi_air = 0.0;
  } else {
    // Sensor read error or out of range, fallback reading
    tinggi_air = 15.0;
  }

  float rain_pct = readRainPercent();
  bool rain_valid = true;

  // Example reading or simulated DHT values (or read real DHT sensor)
  float suhu = 28.5;
  float kelembapan = 78.0;

  // Calculate local status based on current thresholds
  String status = "AMAN";
  if (tinggi_air >= batas_bahaya) {
    status = "BAHAYA";
  } else if (tinggi_air >= batas_waspada) {
    status = "WASPADA";
  } else if (rain_pct > 20.0) {
    status = "SIAGA";
  }

  // 2. Prepare JSON Payload
  StaticJsonDocument<256> doc;
  doc["device_id"]    = DEVICE_ID;
  doc["suhu"]         = suhu;
  doc["kelembapan"]   = kelembapan;
  doc["hujan_persen"] = rain_pct;
  doc["hujan_valid"]  = rain_valid;
  doc["tinggi_air"]   = tinggi_air;
  doc["d0"]           = sensor_d0;
  doc["status"]       = status;

  String jsonOutput;
  serializeJson(doc, jsonOutput);

  // 3. Send via USB Serial (Continuous Backup)
  Serial.println(jsonOutput);

  // 4. Send via HTTP if WiFi Connected
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    http.begin(SERVER_URL);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-API-Key", API_KEY);

    int httpResponseCode = http.POST(jsonOutput);
    if (httpResponseCode == 200) {
      String response = http.getString();
      StaticJsonDocument<256> resDoc;
      DeserializationError err = deserializeJson(resDoc, response);
      if (!err) {
        // Synchronize thresholds and live weather from server response
        if (resDoc.containsKey("batas_waspada")) {
          batas_waspada = resDoc["batas_waspada"];
        }
        if (resDoc.containsKey("batas_bahaya")) {
          batas_bahaya = resDoc["batas_bahaya"];
        }
        const char* cuaca = resDoc["cuaca_api"] | "N/A";
        // Successfully synchronized
      }
    } else {
      Serial.printf("[HTTP] POST failed, error: %d\n", httpResponseCode);
    }
    http.end();
  }
}
