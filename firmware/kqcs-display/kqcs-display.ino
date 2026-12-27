/*
  KQCs card display  (ESP32 + 240x320 screen mounted upright, + optional ST25DV16K NFC tag)

  The website draws the whole screen (KQCs, customer details, QR code - Arabic works too) and sends it as one small
  black-and-white picture over USB or Bluetooth. This sketch shows it, answers "who are you?", and (if an ST25DV16K is wired up)
  writes the card link to the NFC tag so a phone can tap to open it.

  The display driver, colours, rotation and mirroring are NOT fixed in the code: they are saved in the board's memory and
  you change them from the website (sidebar > Card display > Display setup), with a test pattern to check the result.

  Libraries (Arduino IDE > Library Manager):  "LovyanGFX" by lovyan03, "NimBLE-Arduino" 2.x by h2zero
  Bluetooth pairing: the screen shows a 6-digit code that must be typed on the phone or PC.
  Board: "ESP32 Dev Module"   See firmware/README.md for wiring and troubleshooting.
*/
#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>
#include <esp_mac.h>
#include <esp_system.h>
#include <NimBLEDevice.h>
#include <freertos/stream_buffer.h>
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include "protocol.h"
#include "nfc_st25dv.h"

#define FW_VERSION "1.4.0"
#define DEVICE_ID  "KQCS-DISPLAY"

// ============================ YOUR BOARD'S PINS ============================
// Preset: ESP32-2432S028R "Cheap Yellow Display" (CYD). Other boards: edit the CUSTOM block.
#define BOARD_CYD
#if defined(BOARD_CYD)
  static const int PIN_SCLK = 14, PIN_MOSI = 13, PIN_MISO = 12, PIN_DC = 2, PIN_CS = 15, PIN_RST = -1, PIN_BL = 21;
  static const int NFC_SDA = 27, NFC_SCL = 22;   // CYD "CN1" connector (not GPIO 21: that is the backlight)
#else  // CUSTOM
  static const int PIN_SCLK = 18, PIN_MOSI = 23, PIN_MISO = -1, PIN_DC = 27, PIN_CS = 14, PIN_RST = 33, PIN_BL = 32;
  static const int NFC_SDA = 21, NFC_SCL = 22;
#endif
// ===========================================================================

static const size_t MAX_LINE = 24000;

// ---- display settings, saved in the board's memory and changed from the website ----
struct DisplayCfg {
  bool st7789 = true;     // driver chip: ST7789 (newer boards) or ILI9341 (older ones)
  int  invert = -1;       // -1 = automatic for the chip, 0 = off, 1 = on  (fixes inverted colours)
  bool rgbSwap = false;   // swap red and blue
  int  rot = 0;           // 0 = upright (240 wide x 320 high), 1, 2 = upside down, 3
  bool mirror = false;    // mirror the picture (fixes reversed letters)
};
static DisplayCfg dcfg;
static Preferences prefs;

static void loadCfg() {
  prefs.begin("kqcs", true);
  dcfg.st7789 = prefs.getUChar("panel", 1) == 1;
  dcfg.invert = prefs.getChar("inv", -1);
  dcfg.rgbSwap = prefs.getUChar("rgb", 0) == 1;
  dcfg.rot = prefs.getUChar("rot", 0) & 3;
  dcfg.mirror = prefs.getUChar("mir", 0) == 1;
  prefs.end();
}
static void saveCfg() {
  prefs.begin("kqcs", false);
  prefs.putUChar("panel", dcfg.st7789 ? 1 : 0);
  prefs.putChar("inv", (int8_t)dcfg.invert);
  prefs.putUChar("rgb", dcfg.rgbSwap ? 1 : 0);
  prefs.putUChar("rot", (uint8_t)dcfg.rot);
  prefs.putUChar("mir", dcfg.mirror ? 1 : 0);
  prefs.end();
}

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ILI9341 ili;
  lgfx::Panel_ST7789 st;
  lgfx::Bus_SPI bus;
  lgfx::Light_PWM light;
 public:
  explicit LGFX(const DisplayCfg& d) {
    { auto c = bus.config();
      c.spi_host = SPI2_HOST; c.spi_mode = 0; c.freq_write = 40000000; c.freq_read = 16000000;
      c.spi_3wire = false; c.use_lock = true; c.dma_channel = SPI_DMA_CH_AUTO;
      c.pin_sclk = PIN_SCLK; c.pin_mosi = PIN_MOSI; c.pin_miso = PIN_MISO; c.pin_dc = PIN_DC;
      bus.config(c); }
    lgfx::Panel_Device* p = d.st7789 ? static_cast<lgfx::Panel_Device*>(&st) : static_cast<lgfx::Panel_Device*>(&ili);
    p->setBus(&bus);
    { auto c = p->config();
      c.pin_cs = PIN_CS; c.pin_rst = PIN_RST; c.pin_busy = -1;
      c.panel_width = 240; c.panel_height = 320; c.offset_x = 0; c.offset_y = 0; c.offset_rotation = 0;
      c.dummy_read_pixel = 8; c.dummy_read_bits = 1; c.readable = false;
      c.invert = d.invert >= 0 ? (d.invert == 1) : d.st7789;
      c.rgb_order = d.rgbSwap; c.dlen_16bit = false; c.bus_shared = false;
      p->config(c); }
    { auto c = light.config();
      c.pin_bl = PIN_BL; c.invert = false; c.freq = 44100; c.pwm_channel = 7;
      light.config(c); p->setLight(&light); }
    setPanel(p);
  }
};

static LGFX* tft = nullptr;
static St25dv nfc;
static std::string line, bleLine;
static bool overflow = false, bleOverflow = false;
static bool replyBle = false;                          // answer on the channel the command came from

// ---- Bluetooth (Nordic UART service: same one-line JSON commands as USB) ----
#define NUS_SERVICE "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define NUS_RX      "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
#define NUS_TX      "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
static StreamBufferHandle_t bleIn;
static NimBLECharacteristic* bleTx = nullptr;
static volatile uint32_t passkey = 0;                  // shown while a phone or PC is pairing
static volatile bool passkeyChanged = false, bleDropped = false, bleUsed = false;

class BleServerEvents : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* s, NimBLEConnInfo& i) override { s->updateConnParams(i.getConnHandle(), 6, 12, 0, 400); }   // faster transfers
  uint32_t onPassKeyDisplay() override { passkey = esp_random() % 900000 + 100000; passkeyChanged = true; return passkey; }
  void onAuthenticationComplete(NimBLEConnInfo&) override { if (passkey) { passkey = 0; passkeyChanged = true; } }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override { passkey = 0; if (bleUsed) bleDropped = true; else passkeyChanged = true; bleUsed = false; }
};
class BleRxEvents : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo&) override {
    const NimBLEAttValue v = c->getValue();
    bleUsed = true;                                    // only paired devices get this far
    xStreamBufferSend(bleIn, v.data(), v.size(), pdMS_TO_TICKS(1000));
  }
};

static void startBle() {
  bleIn = xStreamBufferCreate(4096, 1);
  uint8_t mac[6]; esp_read_mac(mac, ESP_MAC_BT);
  char name[24];
  snprintf(name, sizeof(name), "KQCs-Display-%02X%02X", mac[4], mac[5]);
  NimBLEDevice::init(name);
  NimBLEDevice::setMTU(517);
  NimBLEDevice::setSecurityAuth(true, true, true);     // bonding, passkey required, secure connections
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
  NimBLEServer* server = NimBLEDevice::createServer();
  server->setCallbacks(new BleServerEvents());
  server->advertiseOnDisconnect(true);
  NimBLEService* svc = server->createService(NUS_SERVICE);
  NimBLECharacteristic* rx = svc->createCharacteristic(NUS_RX, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_ENC | NIMBLE_PROPERTY::WRITE_AUTHEN);
  rx->setCallbacks(new BleRxEvents());
  bleTx = svc->createCharacteristic(NUS_TX, NIMBLE_PROPERTY::NOTIFY);
  svc->start();
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(NUS_SERVICE);
  adv->enableScanResponse(true);                       // before setName: the name doesn't fit next to the service id
  adv->setName(name);
  adv->start();
}

static int W() { return tft->width(); }
static int H() { return tft->height(); }

static void centered(const char* text, int y, int size) {
  tft->setTextSize(size);
  tft->drawString(text, (W() - tft->textWidth(text)) / 2, y);
}

static void drawIdle() {
  tft->fillScreen(TFT_BLACK);
  tft->setTextColor(TFT_WHITE, TFT_BLACK);
  centered("KQCs", H() / 2 - 50, 5);
  centered("Ready for the next card", H() / 2 + 10, 1);
  tft->setTextColor(nfc.isPresent() ? TFT_GREEN : TFT_DARKGREY, TFT_BLACK);
  centered(nfc.isPresent() ? "NFC tag ready" : "No NFC tag found", H() / 2 + 40, 1);
  const esp_reset_reason_t why = esp_reset_reason();   // shows why the board restarted by itself, if it did
  const char* bad = why == ESP_RST_BROWNOUT ? "Restarted: LOW POWER"
                  : why == ESP_RST_PANIC || why == ESP_RST_INT_WDT || why == ESP_RST_TASK_WDT || why == ESP_RST_WDT ? "Restarted: CRASH" : nullptr;
  if (bad) { tft->setTextColor(TFT_ORANGE, TFT_BLACK); centered(bad, H() / 2 + 64, 1); }
}

// Payment screen drawn on the board itself: only a short link travels, so it appears at once, even over Bluetooth.
static void drawPay(const std::string& url, const std::string& amount) {
  const int w = W(), h = H();
  const bool tall = h >= w;
  const int side = tall ? (w < h - 64 ? w : h - 64) - 8 : (h < w - 120 ? h : w - 120) - 8;
  const int tx = tall ? w / 2 : side + 8 + (w - side - 8) / 2;
  const std::string money = amount + " SAR";
  tft->startWrite();
  tft->fillScreen(TFT_WHITE);
  tft->setTextColor(TFT_BLACK, TFT_WHITE);
  tft->setTextDatum(middle_center);
  tft->setTextSize(tall ? 3 : 2);
  tft->drawString(money.c_str(), tx, tall ? 18 : h / 2 - 16);
  tft->setTextSize(tall ? 2 : 1);
  tft->drawString("Tap or scan", tx, tall ? 46 : h / 2 + 16);
  tft->setTextDatum(top_left);
  tft->qrcode(url.c_str(), tall ? (w - side) / 2 : 4, tall ? h - side - 4 : (h - side) / 2, side, 4, true);
  tft->endWrite();
}

// Shows what a correct screen looks like: the big F must read normally, the colours must match their names.
static void drawTest() {
  const int w = W(), h = H();
  tft->startWrite();
  tft->fillScreen(TFT_WHITE);
  tft->drawRect(0, 0, w, h, TFT_BLACK);
  tft->drawRect(1, 1, w - 2, h - 2, TFT_BLACK);
  tft->setTextColor(TFT_BLACK, TFT_WHITE);
  tft->setTextSize(9);  tft->drawString("F", 12, 12);
  tft->setTextSize(2);  tft->drawString("TOP-LEFT", 90, 20);
  tft->setTextSize(3);  tft->drawString("KQCs", 90, 48);
  tft->setTextSize(1);  tft->drawString("The big F must look normal.", 8, 98);
  const uint32_t cols[5] = { TFT_RED, TFT_GREEN, TFT_BLUE, TFT_BLACK, TFT_WHITE };
  const char* names[5] = { "R", "G", "B", "K", "W" };
  const int bw = (w - 8) / 5;
  for (int i = 0; i < 5; ++i) {
    tft->fillRect(4 + i * bw, 120, bw, 44, cols[i]);
    tft->drawRect(4 + i * bw, 120, bw, 44, TFT_BLACK);
    tft->setTextColor(i == 3 ? TFT_WHITE : TFT_BLACK, cols[i]);
    tft->setTextSize(2); tft->drawString(names[i], 4 + i * bw + bw / 2 - 5, 134);
  }
  tft->setTextColor(TFT_BLACK, TFT_WHITE);
  tft->setTextSize(1);  tft->drawString("Red, green, blue, black, white", 8, 170);
  char b[48];
  snprintf(b, sizeof(b), "%dx%d  %s", w, h, dcfg.st7789 ? "ST7789" : "ILI9341");
  tft->drawString(b, 8, 184);
  for (int y = 200; y < h - 4; y += 8) tft->drawFastHLine(4, y, w - 8, TFT_BLACK);   // a fine grid: stray pixels would show here
  for (int x = 4; x < w - 4; x += 8) tft->drawFastVLine(x, 200, h - 204, TFT_BLACK);
  tft->endWrite();
}

static void reply(const char* cmd, long seq, bool ok, const char* extra = "") {
  std::string out = std::string("{\"ok\":") + (ok ? "true" : "false") + ",\"cmd\":\"" + cmd + "\",\"seq\":" + std::to_string(seq);
  if (extra[0]) { out += ","; out += extra; }
  out += "}\n";
  if (!replyBle) { Serial.print(out.c_str()); return; }
  for (size_t i = 0; i < out.size(); i += 20) {        // 20 bytes fits every Bluetooth packet size
    bleTx->setValue(reinterpret_cast<const uint8_t*>(out.data()) + i, out.size() - i < 20 ? out.size() - i : 20);
    bleTx->notify();
    delay(8);
  }
}

static const char* nfcText(St25dv::Result r) {
  switch (r) {
    case St25dv::WRITTEN:  return "written";
    case St25dv::NO_CHIP:  return "absent";
    case St25dv::TOO_LONG: return "too_long";
    default:               return "error";
  }
}

static void cfgJson(char* out, size_t n) {
  snprintf(out, n, "\"panel\":\"%s\",\"invert\":%d,\"rgb\":%d,\"rot\":%d,\"mirror\":%d,\"w\":%d,\"h\":%d",
           dcfg.st7789 ? "st7789" : "ili9341", dcfg.invert, dcfg.rgbSwap ? 1 : 0, dcfg.rot, dcfg.mirror ? 1 : 0, W(), H());
}

static void handleLine(const std::string& text) {
  long seq = -1;
  kqcs::jsonGetLong(text, "seq", seq);
  std::string cmd;
  if (!kqcs::jsonGetString(text, "cmd", cmd)) { reply("unknown", seq, false, "\"error\":\"no command\""); return; }

  if (cmd == "hello") {                                // identity: lets the website find this device
    char extra[200], c[120];
    cfgJson(c, sizeof(c));
    snprintf(extra, sizeof(extra), "\"device\":\"%s\",\"fw\":\"%s\",\"nfc\":%s,%s", DEVICE_ID, FW_VERSION, nfc.isPresent() ? "true" : "false", c);
    reply("hello", seq, true, extra);
    return;
  }

  if (cmd == "show") {
    std::string b64, url;
    std::vector<uint8_t> bmp;
    const int w = W(), h = H();
    const size_t need = (size_t)(w / 8) * h;           // one bit per pixel
    long packed = 0;
    kqcs::jsonGetLong(text, "z", packed);
    bool good = kqcs::jsonGetString(text, "bmp", b64) && kqcs::base64Decode(b64, bmp);
    if (good && packed == 1) { std::vector<uint8_t> raw; good = kqcs::unpackRows(bmp, w / 8, need, raw); bmp.swap(raw); }
    if (!good || bmp.size() != need) {
      reply("show", seq, false, "\"error\":\"bad picture\"");
      return;
    }
    tft->startWrite();
    tft->fillScreen(TFT_WHITE);
    tft->drawBitmap(0, 0, bmp.data(), w, h, TFT_BLACK);   // 1 = black pixel, leftmost pixel = highest bit
    tft->endWrite();
    char extra[48];
    if (kqcs::jsonGetString(text, "url", url) && !url.empty()) {
      const St25dv::Result nr = nfc.writeUrl(url);
      if (nr == St25dv::TOO_LONG || nr == St25dv::ERROR) nfc.clear();   // never keep a previous card on the tag
      snprintf(extra, sizeof(extra), "\"nfc\":\"%s\"", nfcText(nr));
    } else {
      if (nfc.isPresent()) nfc.clear();                                 // keep tag in sync: no URL = empty tag
      snprintf(extra, sizeof(extra), "\"nfc\":\"cleared\"");
    }
    reply("show", seq, true, extra);
    return;
  }

  if (cmd == "pay") {
    std::string url, amount;
    if (!kqcs::jsonGetString(text, "url", url) || url.empty() || !kqcs::jsonGetString(text, "amount", amount)) { reply("pay", seq, false, "\"error\":\"no url\""); return; }
    drawPay(url, amount);
    const St25dv::Result nr = nfc.writeUrl(url);
    if (nr == St25dv::TOO_LONG || nr == St25dv::ERROR) nfc.clear();
    char extra[48];
    snprintf(extra, sizeof(extra), "\"nfc\":\"%s\"", nfcText(nr));
    reply("pay", seq, true, extra);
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

  if (cmd == "test") { drawTest(); if (nfc.isPresent()) nfc.clear(); reply("test", seq, true); return; }

  if (cmd == "getconfig") { char c[120]; cfgJson(c, sizeof(c)); reply("getconfig", seq, true, c); return; }

  if (cmd == "config") {                               // save the settings and restart the board so they take effect
    std::string panel; long v = 0;
    if (kqcs::jsonGetString(text, "panel", panel)) dcfg.st7789 = (panel == "st7789");
    if (kqcs::jsonGetLong(text, "invert", v)) dcfg.invert = (v < 0) ? -1 : (v ? 1 : 0);
    if (kqcs::jsonGetLong(text, "rgb", v)) dcfg.rgbSwap = (v != 0);
    if (kqcs::jsonGetLong(text, "rot", v)) dcfg.rot = (int)(v & 3);
    if (kqcs::jsonGetLong(text, "mirror", v)) dcfg.mirror = (v != 0);
    saveCfg();
    reply("config", seq, true);
    Serial.flush();
    delay(150);
    ESP.restart();
    return;
  }

  reply("unknown", seq, false, "\"error\":\"unknown command\"");
}

void setup() {
  Serial.setRxBufferSize(32768);                       // the picture arrives as one long line
  Serial.begin(921600);
  loadCfg();
  tft = new LGFX(dcfg);
  tft->init();
  tft->setRotation(dcfg.rot | (dcfg.mirror ? 4 : 0));  // 4..7 are the mirrored versions of 0..3
  tft->setBrightness(255);
  tft->setTextWrap(false);
  nfc.begin(NFC_SDA, NFC_SCL);                         // fine if no tag is connected
  if (nfc.isPresent()) nfc.clear();                    // start empty to match the idle screen
  line.reserve(16384);
  startBle();
  drawIdle();
  Serial.printf("{\"event\":\"ready\",\"device\":\"%s\",\"fw\":\"%s\"}\n", DEVICE_ID, FW_VERSION);
}

static void feed(char c, std::string& buf, bool& over, bool ble) {
  if (c == '\n') {
    replyBle = ble;
    if (over) { reply("unknown", -1, false, "\"error\":\"line too long\""); over = false; }
    else if (!buf.empty()) handleLine(buf);
    buf.clear();
  } else if (c != '\r') {
    if (buf.size() < MAX_LINE) buf.push_back(c); else over = true;
  }
}

void loop() {
  static uint32_t droppedAt = 0;
  while (Serial.available()) feed((char)Serial.read(), line, overflow, false);
  char chunk[256];
  size_t n;
  while ((n = xStreamBufferReceive(bleIn, chunk, sizeof(chunk), 0)) > 0) {
    droppedAt = 0;                                     // the phone or PC is back
    for (size_t i = 0; i < n; ++i) feed(chunk[i], bleLine, bleOverflow, true);
  }
  if (bleDropped) {                                    // phone left: don't keep a guest's card on screen
    bleDropped = false; passkeyChanged = false;
    bleLine.clear(); bleOverflow = false;
    droppedAt = millis() | 1;                          // a short drop must not wipe the QR; the page reconnects
  }
  if (droppedAt && millis() - droppedAt > 20000) {
    droppedAt = 0;
    drawIdle();
    nfc.clear();
  }
  if (passkeyChanged) {
    passkeyChanged = false;
    drawIdle();
    if (passkey) {
      tft->fillRect(0, H() / 2 - 4, W(), 70, TFT_BLACK);
      tft->setTextColor(TFT_WHITE, TFT_BLACK);
      centered("Bluetooth pairing code", H() / 2, 1);
      centered(std::to_string(passkey).c_str(), H() / 2 + 24, 4);
    }
  }
  delay(2);
}
