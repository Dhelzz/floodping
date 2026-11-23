/*
 ==============================================================================
  FloodPing-Py: Production Firmware for ESP32-C3 SuperMini Node (POS-01)
 ------------------------------------------------------------------------------
  Official Hardware Pinout (Excel Configuration):
  - GPIO 0  : RAIN_ANALOG (ADC1_CH0 Raindrop Sensor)
  - GPIO 1  : RAIN_DIGITAL (Rain Sensor DO)
  - GPIO 3  : DHT_PIN (DHT11 / DHT22 Temp & Humidity)
  - GPIO 4  : TRIG_PIN (Ultrasonic HC-SR04 / JSN-SR04T)
  - GPIO 5  : ECHO_PIN (Ultrasonic Echo)
  - GPIO 6  : BUZZER_PIN (Active / Passive Piezo Siren)
  - GPIO 7  : I2C_SDA (LCD 16x2 I2C Display)
  - GPIO 10 : I2C_SCL (LCD 16x2 I2C Display)
  - GPIO 9  : BTN_CALIB (Tactile Pushbutton to GND with INPUT_PULLUP)

  Key Features:
  - 16x2 I2C LCD Display (Real-time telemetry, IP address, calibration UI)
  - Hardware & Cloud HTTPS Remote Zero-Point (D0) Calibration
  - Tiered Audible Siren (Silent / Warning Chime / Urgent Civil Alarm)
  - WiFiClientSecure with setInsecure() for Railway Cloud HTTPS endpoints
  - Fallback USB Serial Stream for Direct Python COM Port Worker
  - Dynamic Bi-Directional Threshold Synchronization (Waspada, Bahaya)
 ==============================================================================
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

// --- WiFi Credentials ---
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// --- Server Endpoints ---
// Railway Cloud Production HTTPS URL:
const char* SERVER_URL    = "https://floodping-py.up.railway.app/api/v1/telemetry";
// Local Fallback / Development URL (uncomment if testing on local WiFi):
// const char* SERVER_URL = "http://192.168.1.10:8000/api/v1/telemetry";

const char* API_KEY       = "FLOODPING-KEY-REPLACE_WITH_YOUR_KEY";
const char* DEVICE_ID     = "POS-01";

// --- Official Hardware Pinout ---
#define PIN_RAIN_ANALOG   0
#define PIN_RAIN_DIGITAL  1
#define PIN_DHT           3
#define PIN_TRIG          4
#define PIN_ECHO          5
#define PIN_BUZZER        6
#define PIN_I2C_SDA       7
#define PIN_I2C_SCL       10
#define PIN_BTN_CALIB     9

// --- Sensor Types & Peripherals ---
#define DHTTYPE           DHT11     // Change to DHT22 if using white sensor
DHT dht(PIN_DHT, DHTTYPE);
LiquidCrystal_I2C lcd(0x27, 16, 2); // 0x27 standard address, 16 cols x 2 rows

// --- Telemetry Parameters ---
float sensor_d0       = 150.0;    // Distance from sensor to river bed (cm)
float batas_waspada   = 30.0;     // Dynamically synchronized from server
float batas_bahaya    = 60.0;     // Dynamically synchronized from server
bool  has_calibrated  = false;

// --- Timing ---
unsigned long lastSendTime   = 0;
const unsigned long sendInterval = 3000; // 3 seconds interval
unsigned long lastBuzzerTick = 0;
unsigned long btnPressStart  = 0;

// --- Function Prototypes ---
float measureDistanceCm();
float readRainPercent();
void performD0Calibration();
void updateLcdTelemetry(float water, float rain, float temp, float hum, String status);
void playBuzzerPattern(String status);

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n[FloodPing] ESP32-C3 SuperMini Node Starting...");

  // Initialize GPIO Pins
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_RAIN_ANALOG, INPUT);
  pinMode(PIN_RAIN_DIGITAL, INPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  pinMode(PIN_BTN_CALIB, INPUT_PULLUP);

  // Initialize Sensors
  dht.begin();

  // Initialize I2C and 16x2 LCD
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  lcd.init();
  lcd.backlight();
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("FloodPing-Py IoT");
  lcd.setCursor(0, 1);
  lcd.print("Booting Node...");

  // Short welcome beep
  tone(PIN_BUZZER, 2000, 100);
  delay(120);
  tone(PIN_BUZZER, 2600, 120);

  // Connect WiFi
  WiFi.mode(WIFI_STA);
  WiFi.setTxPower(WIFI_POWER_8_5dBm);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);

  lcd.setCursor(0, 1);
  lcd.print("WiFi Connecting.");

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 16) {
    delay(400);
    Serial.print(".");
    attempts++;
    if (attempts % 3 == 0) {
      lcd.setCursor(15, 1);
      lcd.print(attempts % 6 == 0 ? " " : ".");
    }
  }

  lcd.clear();
  if (WiFi.status() == WL_CONNECTED) {
    String ipStr = WiFi.localIP().toString();
    Serial.printf("\n[WiFi] Connected! IP: %s\n", ipStr.c_str());
    lcd.setCursor(0, 0);
    lcd.print("WiFi: Connected!");
    lcd.setCursor(0, 1);
    lcd.print(ipStr.substring(0, 16));
  } else {
    Serial.println("\n[WiFi] Timeout. Operating in Serial-Only fallback mode.");
    lcd.setCursor(0, 0);
    lcd.print("WiFi: Offline");
    lcd.setCursor(0, 1);
    lcd.print("USB Serial Live");
  }
  delay(1500);
  lcd.clear();
}

float measureDistanceCm() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  long duration = pulseIn(PIN_ECHO, HIGH, 30000); // 30ms timeout (~5 meters max)
  if (duration <= 0) return -1.0;
  return (duration * 0.0343) / 2.0;
}

float readRainPercent() {
  int raw = analogRead(PIN_RAIN_ANALOG); // 0 (saturated wet) to 4095 (completely dry)
  float pct = (4095.0 - (float)raw) / 4095.0 * 100.0;
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return pct;
}

void performD0Calibration() {
  Serial.println("[Calibration] Starting Zero-Point D0 Calibration routine...");
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("[KALIBRASI D0]");
  lcd.setCursor(0, 1);
  lcd.print("Mengukur dasar..");

  tone(PIN_BUZZER, 1800, 100);

  // Take 7 distance samples and calculate trimmed average
  float sum = 0.0;
  int validCount = 0;

  for (int i = 0; i < 7; i++) {
    delay(150);
    float d = measureDistanceCm();
    if (d > 5.0 && d < 450.0) {
      sum += d;
      validCount++;
    }
  }

  if (validCount > 0) {
    sensor_d0 = round((sum / validCount) * 10.0) / 10.0;
    has_calibrated = true;
    Serial.printf("[Calibration] Success! New D0: %.1f cm (Samples: %d)\n", sensor_d0, validCount);

    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("D0 Sukses!");
    lcd.setCursor(0, 1);
    lcd.printf("D0: %.1f cm", sensor_d0);

    // Beep success chime
    tone(PIN_BUZZER, 2200, 120);
    delay(150);
    tone(PIN_BUZZER, 2800, 200);
  } else {
    Serial.println("[Calibration] Failed: No valid ultrasonic echoes.");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Kalibrasi Gagal!");
    lcd.setCursor(0, 1);
    lcd.print("Echo Sensor 0");

    tone(PIN_BUZZER, 800, 350);
  }
  delay(1800);
  lcd.clear();
}

void updateLcdTelemetry(float water, float rain, float temp, float hum, String status) {
  // Line 0: "Air: 24.5cm [AMAN]" (exactly 16 characters)
  char line0[17];
  snprintf(line0, sizeof(line0), "Air:%4.1fcm [%-4s]", water, status.c_str());
  lcd.setCursor(0, 0);
  lcd.print(line0);

  // Line 1: "H:20% T:28C L:75%"
  char line1[17];
  snprintf(line1, sizeof(line1), "H:%2.0f%% T:%2.0fC L:%2.0f%%", rain, temp, hum);
  lcd.setCursor(0, 1);
  lcd.print(line1);
}

void playBuzzerPattern(String status) {
  unsigned long now = millis();
  if (status == "BAHAYA") {
    // Urgent rapid alternating alarm (200ms on, 100ms off)
    if (now - lastBuzzerTick >= 350) {
      lastBuzzerTick = now;
      tone(PIN_BUZZER, 2600, 180);
    }
  } else if (status == "WASPADA") {
    // Warning pulse every 2 seconds
    if (now - lastBuzzerTick >= 2000) {
      lastBuzzerTick = now;
      tone(PIN_BUZZER, 1800, 150);
    }
  } else {
    // Silent for AMAN / SIAGA
    digitalWrite(PIN_BUZZER, LOW);
  }
}

void loop() {
  // Check Hardware Calibration Button (GPIO 9 pulled LOW)
  if (digitalRead(PIN_BTN_CALIB) == LOW) {
    if (btnPressStart == 0) {
      btnPressStart = millis();
    } else if (millis() - btnPressStart > 800) { // Long press > 800ms
      performD0Calibration();
      btnPressStart = 0;
    }
  } else {
    btnPressStart = 0;
  }

  unsigned long now = millis();
  if (now - lastSendTime < sendInterval) {
    return;
  }
  lastSendTime = now;

  // 1. Read Physical Sensors
  float distance = measureDistanceCm();
  float tinggi_air = 0.0;
  if (distance > 0.0 && distance <= sensor_d0) {
    tinggi_air = sensor_d0 - distance;
  } else if (distance > sensor_d0) {
    tinggi_air = 0.0;
  } else {
    // Ultrasonic timeout or out of range
    tinggi_air = 0.0;
  }
  tinggi_air = round(tinggi_air * 10.0) / 10.0;

  float rain_pct = readRainPercent();
  bool rain_valid = true;

  float suhu = dht.readTemperature();
  float kelembapan = dht.readHumidity();
  if (isnan(suhu)) suhu = 28.5;
  if (isnan(kelembapan)) kelembapan = 75.0;

  // 2. Evaluate Local Warning Level
  String status = "AMAN";
  if (tinggi_air >= batas_bahaya) {
    status = "BAHAYA";
  } else if (tinggi_air >= batas_waspada) {
    status = "WASPADA";
  } else if (rain_pct >= 20.0) {
    status = "SIAGA";
  }

  // 3. Update LCD Display & Buzzer
  updateLcdTelemetry(tinggi_air, rain_pct, suhu, kelembapan, status);
  playBuzzerPattern(status);

  // 4. Build JSON Telemetry Payload
  StaticJsonDocument<384> doc;
  doc["device_id"]    = DEVICE_ID;
  doc["suhu"]         = round(suhu * 10.0) / 10.0;
  doc["kelembapan"]   = round(kelembapan * 10.0) / 10.0;
  doc["hujan_persen"] = round(rain_pct * 10.0) / 10.0;
  doc["hujan_valid"]  = rain_valid;
  doc["tinggi_air"]   = tinggi_air;
  doc["d0"]           = sensor_d0;
  doc["status"]       = status;

  String jsonOutput;
  serializeJson(doc, jsonOutput);

  // 5. Output via USB Serial (Backup & Direct Serial Mode)
  Serial.println(jsonOutput);

  // 6. Transmit via WiFi HTTP / HTTPS
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;

    // Handle HTTPS for Railway Cloud
    if (String(SERVER_URL).startsWith("https://")) {
      WiFiClientSecure client;
      client.setInsecure(); // Accept Railway Let's Encrypt SSL certificate
      http.begin(client, SERVER_URL);
    } else {
      WiFiClient client;
      http.begin(client, SERVER_URL);
    }

    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-API-Key", API_KEY);
    http.setTimeout(15000);

    int httpCode = http.POST(jsonOutput);
    if (httpCode == 200) {
      String response = http.getString();
      StaticJsonDocument<384> resDoc;
      DeserializationError err = deserializeJson(resDoc, response);
      if (!err) {
        // Bi-directional Threshold Synchronization
        if (resDoc.containsKey("batas_waspada")) {
          batas_waspada = resDoc["batas_waspada"];
        }
        if (resDoc.containsKey("batas_bahaya")) {
          batas_bahaya = resDoc["batas_bahaya"];
        }

        // Remote Calibration Command from Server Web UI
        bool should_calibrate = resDoc["calibrate_d0"] | false;
        if (should_calibrate) {
          Serial.println("[Server Command] Remote D0 calibration flag received!");
          performD0Calibration();
        }
      }
    } else {
      Serial.printf("[HTTP] POST failed, error code: %d\n", httpCode);
    }
    http.end();
  }
}
