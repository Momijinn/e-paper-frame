#include <WiFi.h>
#include <HTTPClient.h>
#include <esp_sleep.h>
#include <time.h>
#include <Seeed_GFX.h>
#include "board/boards/XIAO_ePaper_Boards.h"
#include "panel/configs/Seeed_Panel_Configs.h"
#include "driver/epaper/Driver_T133A01.h"
#include "panel/Panel_EPaper.h"
#include "secrets.h"

Seeed_GFX display;

static const uint16_t W = 1200;
static const uint16_t H = 1600;
static const uint32_t FRAME_BYTES = 960000;
static const uint32_t RETRY_S = 15 * 60;
static const int UPDATE_HOURS[] = {6, 9, 12, 15, 18, 21};

bool connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start > 20000) return false;
    delay(200);
  }
  return true;
}

bool syncTime() {
  configTzTime("JST-9", "ntp.nict.jp", "pool.ntp.org");
  struct tm t;
  return getLocalTime(&t, 10000);
}

uint32_t secondsUntilNextUpdate() {
  time_t now;
  time(&now);
  struct tm t;
  localtime_r(&now, &t);
  uint32_t s = t.tm_hour * 3600 + t.tm_min * 60 + t.tm_sec;
  for (int h : UPDATE_HOURS) {
    uint32_t target = h * 3600;
    if (target > s) return target - s;
  }
  return 24 * 3600 - s + UPDATE_HOURS[0] * 3600;
}

bool fetchFrame(uint8_t* buf) {
  HTTPClient http;
  http.setTimeout(30000);
  http.begin(FRAME_URL);
  int code = http.GET();
  Serial.printf("http code=%d\n", code);
  if (code != HTTP_CODE_OK) {
    http.end();
    return false;
  }
  WiFiClient* stream = http.getStreamPtr();
  stream->setTimeout(30000);
  size_t got = 0;
  while (got < FRAME_BYTES) {
    size_t n = stream->readBytes(buf + got, FRAME_BYTES - got);
    if (n == 0) break;
    got += n;
  }
  Serial.printf("received=%u\n", (unsigned)got);
  http.end();
  return got == FRAME_BYTES;
}

bool drawFrame(const uint8_t* buf) {
  if (!display.begin<Board_XIAO_ePaper_EE02, Config_Seeed_ePaper_13inch3_Colorful_T133A01>()) {
    Serial.println(display.lastResult().message);
    return false;
  }
  if (!display.pushImage4BPP(0, 0, W, H, buf, false)) {
    Serial.println("pushImage4BPP NG");
    return false;
  }
  const GfxResult r = display.refresh();
  if (!r) {
    Serial.println(r.message);
    return false;
  }
  return true;
}

void sleepFor(uint32_t seconds) {
  esp_sleep_enable_timer_wakeup((uint64_t)seconds * 1000000ULL);
  esp_deep_sleep_start();
}

void setup() {
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 3000) delay(10);
  delay(500);
  Serial.println("boot");
  uint32_t sleepS = RETRY_S;

  if (!connectWifi()) {
    Serial.printf("wifi NG status=%d\n", WiFi.status());
  } else if (!syncTime()) {
    Serial.println("ntp NG");
  } else {
    Serial.println("wifi/ntp OK");
    uint8_t* buf = (uint8_t*)ps_malloc(FRAME_BYTES);
    Serial.printf("buf=%p\n", buf);
    if (!buf) {
      Serial.println("ps_malloc NG");
    } else if (!fetchFrame(buf)) {
      Serial.println("fetch NG");
    } else {
      Serial.println("fetch OK");
      WiFi.disconnect(true);
      if (drawFrame(buf)) {
        Serial.println("draw done");
        sleepS = secondsUntilNextUpdate();
      }
    }
    free(buf);
  }

  WiFi.disconnect(true);
  Serial.printf("sleep %u s\n", (unsigned)sleepS);
  Serial.flush();
  sleepFor(sleepS);
}

void loop() {}
