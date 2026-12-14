/*
  KQCs card display
  ESP32 + 320x240 screen (+ optional ST25DV16K NFC tag)

  The website draws the whole screen (QR code, name, balance - Arabic works too) and sends it as one small
  black-and-white picture over USB. This sketch shows it, answers "who are you?", and (if an ST25DV16K is
  wired up) writes the card link to the NFC tag so a phone can tap to open it.

  Libraries (Arduino IDE > Library Manager):  "LovyanGFX" by lovyan03
  Board: "ESP32 Dev Module"   Upload speed: 460800 or lower if uploads fail
  See firmware/README.md for wiring and troubleshooting.
*/
#include <Arduino.h>
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include "protocol.h"
#include "nfc_st25dv.h"

#define FW_VERSION "1.0.0"
#define DEVICE_ID  "KQCS-DISPLAY"

// ============================ 1. YOUR BOARD ============================
#define BOARD_CYD        // "Cheap Yellow Display" ESP32-2432S028R, 2.8" 320x240. For any other board: comment this out and edit CUSTOM.

#if defined(BOARD_CYD)
  #define PANEL_ILI9341                 // the CYD with TWO USB ports usually has an ST7789: use PANEL_ST7789 instead
  static const int PIN_SCLK = 14, PIN_MOSI = 13, PIN_MISO = 12, PIN_DC = 2, PIN_CS = 15, PIN_RST = -1, PIN_BL = 21;
  static const int NFC_SDA = 27, NFC_SCL = 22;   // CYD "CN1" connector (check your board's pin labels)
  static const int ROTATION = 1;                 // landscape. If the picture is upside down use 3
#else  // CUSTOM
  #define PANEL_ILI9341                 // or PANEL_ST7789
  static const int PIN_SCLK = 18, PIN_MOSI = 23, PIN_MISO = -1, PIN_DC = 27, PIN_CS = 14, PIN_RST = 33, PIN_BL = 32;
  static const int NFC_SDA = 21, NFC_SCL = 22;
  static const int ROTATION = 1;
#endif
// ======================================================================

static const int SCREEN_W = 320, SCREEN_H = 240;
static const size_t BITMAP_BYTES = (SCREEN_W / 8) * SCREEN_H;   // 9600: one bit per pixel
static const size_t MAX_LINE = 24000;

class LGFX : public lgfx::LGFX_Device {
#if defined(PANEL_ST7789)
  lgfx::Panel_ST7789 panel;
#else
  lgfx::Panel_ILI9341 panel;
#endif
  lgfx::Bus_SPI bus;
  lgfx::Light_PWM light;
 public:
  LGFX() {
    { auto c = bus.config();
      c.spi_host = SPI2_HOST; c.spi_mode = 0; c.freq_write = 40000000; c.freq_read = 16000000;
      c.spi_3wire = false; c.use_lock = true; c.dma_channel = SPI_DMA_CH_AUTO;
      c.pin_sclk = PIN_SCLK; c.pin_mosi = PIN_MOSI; c.pin_miso = PIN_MISO; c.pin_dc = PIN_DC;
      bus.config(c); panel.setBus(&bus); }
    { auto c = panel.config();
      c.pin_cs = PIN_CS; c.pin_rst = PIN_RST; c.pin_busy = -1;
      c.panel_width = 240; c.panel_height = 320; c.offset_x = 0; c.offset_y = 0; c.offset_rotation = 0;
      c.dummy_read_pixel = 8; c.dummy_read_bits = 1; c.readable = true;
#if defined(PANEL_ST7789)
      c.invert = true;
#else
      c.invert = false;
#endif
      c.rgb_order = false; c.dlen_16bit = false; c.bus_shared = false;
      panel.config(c); }
    { auto c = light.config();
      c.pin_bl = PIN_BL; c.invert = false; c.freq = 44100; c.pwm_channel = 7;
      light.config(c); panel.setLight(&light); }
    setPanel(&panel);
  }
};

static LGFX tft;
static St25dv nfc;
static std::string line;
static bool overflow = false;

static void centered(const char* text, int y, int size) {
  tft.setTextSize(size);
  tft.drawString(text, (SCREEN_W - tft.textWidth(text)) / 2, y);
}

static void drawIdle() {
  tft.fillScreen(TFT_BLACK);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  centered("KQCs", 70, 5);
  centered("Ready for the next card", 135, 2);
  tft.setTextColor(nfc.isPresent() ? TFT_GREEN : TFT_DARKGREY, TFT_BLACK);
  centered(nfc.isPresent() ? "NFC tag ready" : "No NFC tag found", 185, 1);
}

static void reply(const char* cmd, long seq, bool ok, const char* extra = "") {
  Serial.print("{\"ok\":");  Serial.print(ok ? "true" : "false");
  Serial.print(",\"cmd\":\""); Serial.print(cmd);
  Serial.print("\",\"seq\":"); Serial.print(seq);
  if (extra[0]) { Serial.print(","); Serial.print(extra); }
  Serial.print("}\n");
}

static const char* nfcText(St25dv::Result r) {
  switch (r) {
    case St25dv::WRITTEN:  return "written";
    case St25dv::NO_CHIP:  return "absent";
    case St25dv::TOO_LONG: return "too_long";
    default:               return "error";
  }
}

static void handleLine(const std::string& text) {
  long seq = -1;
  kqcs::jsonGetLong(text, "seq", seq);
  std::string cmd;
  if (!kqcs::jsonGetString(text, "cmd", cmd)) { reply("unknown", seq, false, "\"error\":\"no command\""); return; }

  if (cmd == "hello") {                                // identity: lets the website find this device
    char extra[160];
    snprintf(extra, sizeof(extra), "\"device\":\"%s\",\"fw\":\"%s\",\"w\":%d,\"h\":%d,\"nfc\":%s",
             DEVICE_ID, FW_VERSION, SCREEN_W, SCREEN_H, nfc.isPresent() ? "true" : "false");
    reply("hello", seq, true, extra);
    return;
  }

  if (cmd == "show") {
    std::string b64, url;
    std::vector<uint8_t> bmp;
    if (!kqcs::jsonGetString(text, "bmp", b64) || !kqcs::base64Decode(b64, bmp) || bmp.size() != BITMAP_BYTES) {
      reply("show", seq, false, "\"error\":\"bad picture\"");
      return;
    }
    tft.startWrite();
    tft.fillScreen(TFT_WHITE);
    tft.drawBitmap(0, 0, bmp.data(), SCREEN_W, SCREEN_H, TFT_BLACK);   // 1 = black pixel, leftmost pixel = highest bit
    tft.endWrite();
    char extra[48];
    if (kqcs::jsonGetString(text, "url", url) && !url.empty()) snprintf(extra, sizeof(extra), "\"nfc\":\"%s\"", nfcText(nfc.writeUrl(url)));
    else snprintf(extra, sizeof(extra), "\"nfc\":\"skipped\"");
    reply("show", seq, true, extra);
    return;
  }

  if (cmd == "nfc") {                                  // only update the tag
    std::string url;
    if (!kqcs::jsonGetString(text, "url", url) || url.empty()) { reply("nfc", seq, false, "\"error\":\"no url\""); return; }
    char extra[48];
    snprintf(extra, sizeof(extra), "\"nfc\":\"%s\"", nfcText(nfc.writeUrl(url)));
    reply("nfc", seq, true, extra);
    return;
  }

  if (cmd == "clear") {                                // back to the idle screen and an empty tag (privacy)
    drawIdle();
    char extra[48];
    snprintf(extra, sizeof(extra), "\"nfc\":\"%s\"", nfc.isPresent() ? nfcText(nfc.clear()) : "absent");
    reply("clear", seq, true, extra);
    return;
  }

  reply("unknown", seq, false, "\"error\":\"unknown command\"");
}

void setup() {
  Serial.setRxBufferSize(32768);                       // the picture arrives as one long line
  Serial.begin(921600);
  tft.init();
  tft.setRotation(ROTATION);
  tft.setBrightness(255);
  tft.setTextWrap(false);
  nfc.begin(NFC_SDA, NFC_SCL);                         // fine if no tag is connected
  line.reserve(16384);
  drawIdle();
  Serial.printf("{\"event\":\"ready\",\"device\":\"%s\",\"fw\":\"%s\"}\n", DEVICE_ID, FW_VERSION);
}

void loop() {
  while (Serial.available()) {
    const int c = Serial.read();
    if (c == '\n') {
      if (overflow) { reply("unknown", -1, false, "\"error\":\"line too long\""); overflow = false; }
      else if (!line.empty()) handleLine(line);
      line.clear();
    } else if (c != '\r' && c >= 0) {
      if (line.size() < MAX_LINE) line.push_back((char)c); else overflow = true;
    }
  }
}
