/*
  KQCs cashier terminal  (ESP32 + 240x320 TOUCH screen mounted upright, + ST25DV16K NFC tag)

  The cashier types the amount and presses CHARGE. The terminal asks the website for a one-time payment link,
  writes it to the NFC tag and shows it as a QR code. The customer taps (or scans) it, their phone lists the cards
  saved on it, they confirm, and the terminal shows APPROVED. No barcode scanning.

  Set-up is done from a phone: the terminal opens its own Wi-Fi network with a set-up page.
  Hold the BOOT button for 3 seconds at any time to open set-up again.

  Library: "LovyanGFX". Board: "ESP32 Dev Module", ESP32 Arduino core 3.x. See firmware/README.md.
*/
#include <Arduino.h>
#include <Wire.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <NetworkClientSecure.h>
#include <HTTPClient.h>
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include "protocol.h"
#include "nfc_st25dv.h"

// ============================ YOUR BOARD'S PINS ============================
// Preset: ESP32-2432S028R "Cheap Yellow Display" (CYD), resistive touch (XPT2046).
static const int PIN_SCLK = 14, PIN_MOSI = 13, PIN_MISO = 12, PIN_DC = 2, PIN_CS = 15, PIN_RST = -1, PIN_BL = 21;
static const int TOUCH_SCLK = 25, TOUCH_MOSI = 32, TOUCH_MISO = 39, TOUCH_CS = 33;
static const int NFC_SDA = 27, NFC_SCL = 22;   // CYD "CN1" connector
static const int PIN_BOOT = 0;
// ===========================================================================

// Root certificates built into the ESP32 core, so the website's identity is really checked.
extern const uint8_t caStart[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t caEnd[] asm("_binary_x509_crt_bundle_end");

struct Config {
  String ssid, wifiPass, server, merchantId, merchantPass, token, merchant;
  bool st7789 = true, rgbSwap = false, mirror = false, calibrated = false;
  int invert = -1, rot = 0;
  uint16_t cal[8] = {0};
};
static Config cfg;
static Preferences prefs;

static void loadCfg() {
  prefs.begin("kqcsc", false);
  cfg.ssid = prefs.getString("ssid", "");         cfg.wifiPass = prefs.getString("wpass", "");
  cfg.server = prefs.getString("server", "");     cfg.merchantId = prefs.getString("mid", "");
  cfg.merchantPass = prefs.getString("mpass", ""); cfg.token = prefs.getString("token", "");
  cfg.merchant = prefs.getString("mname", "");
  cfg.st7789 = prefs.getBool("st", true);         cfg.rgbSwap = prefs.getBool("rgb", false);
  cfg.mirror = prefs.getBool("mir", false);       cfg.invert = prefs.getInt("inv", -1);
  cfg.rot = prefs.getInt("rot", 0);
  cfg.calibrated = prefs.getBytes("cal", cfg.cal, sizeof(cfg.cal)) == sizeof(cfg.cal);
  prefs.end();
}
static void saveText(const char* key, const String& v) { prefs.begin("kqcsc", false); prefs.putString(key, v); prefs.end(); }

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ILI9341 ili;
  lgfx::Panel_ST7789 st;
  lgfx::Bus_SPI bus;
  lgfx::Light_PWM light;
  lgfx::Touch_XPT2046 touch;
 public:
  explicit LGFX(const Config& d) {
    { auto c = bus.config();
      c.spi_host = SPI2_HOST; c.spi_mode = 0; c.freq_write = 40000000; c.freq_read = 16000000;
      c.spi_3wire = false; c.use_lock = true; c.dma_channel = SPI_DMA_CH_AUTO;
      c.pin_sclk = PIN_SCLK; c.pin_mosi = PIN_MOSI; c.pin_miso = PIN_MISO; c.pin_dc = PIN_DC;
      bus.config(c); }
    lgfx::Panel_Device* p = d.st7789 ? static_cast<lgfx::Panel_Device*>(&st) : static_cast<lgfx::Panel_Device*>(&ili);
    p->setBus(&bus);
    { auto c = p->config();
      c.pin_cs = PIN_CS; c.pin_rst = PIN_RST; c.pin_busy = -1;
      c.panel_width = 240; c.panel_height = 320;
      c.readable = false; c.bus_shared = false;
      c.invert = d.invert >= 0 ? (d.invert == 1) : d.st7789;
      c.rgb_order = d.rgbSwap;
      p->config(c); }
    { auto c = light.config();
      c.pin_bl = PIN_BL; c.freq = 44100; c.pwm_channel = 7;
      light.config(c); p->setLight(&light); }
    { auto c = touch.config();
      c.x_min = 300; c.x_max = 3900; c.y_min = 200; c.y_max = 3900;
      c.pin_int = -1; c.bus_shared = false; c.offset_rotation = 0;
      c.spi_host = SPI3_HOST; c.freq = 1000000;
      c.pin_sclk = TOUCH_SCLK; c.pin_mosi = TOUCH_MOSI; c.pin_miso = TOUCH_MISO; c.pin_cs = TOUCH_CS;
      touch.config(c); p->setTouch(&touch); }
    setPanel(p);
  }
};

static LGFX* tft = nullptr;
static St25dv nfc;

enum State { KEYPAD, WAITING, RESULT };
static State state = KEYPAD;
static String amount, chargeId, chargeAmount, lastTxId;
static uint32_t deadline = 0, lastPoll = 0, resultAt = 0;

// ---------------------------------------------------------------- small helpers
static bool isAscii(const String& s) { for (size_t i = 0; i < s.length(); ++i) if ((uint8_t)s[i] > 126) return false; return true; }

static void text(const String& s, int cx, int cy, int size, uint32_t fg, uint32_t bg) {
  tft->setTextSize(size);
  while (size > 1 && tft->textWidth(s) > tft->width() - 8) tft->setTextSize(--size);
  tft->setTextColor(fg, bg);
  tft->setTextDatum(middle_center);
  tft->drawString(s, cx, cy);
  tft->setTextDatum(top_left);
}

static void button(int x, int y, int w, int h, const String& label, uint32_t bg, uint32_t fg, int size) {
  tft->fillRoundRect(x, y, w, h, 6, bg);
  text(label, x + w / 2, y + h / 2, size, fg, bg);
}

static void message(const String& title, const String& line1, const String& line2 = "", uint32_t bg = TFT_BLACK) {
  tft->fillScreen(bg);
  text(title, 120, 110, 3, TFT_WHITE, bg);
  text(line1, 120, 165, 1, TFT_WHITE, bg);
  text(line2, 120, 185, 1, TFT_WHITE, bg);
}

static void restartIntoSetup() {
  prefs.begin("kqcsc", false); prefs.putBool("setup", true); prefs.end();
  message("Set-up", "Restarting...");
  delay(400);
  ESP.restart();
}

static void checkBootButton() {
  static uint32_t since = 0;
  if (digitalRead(PIN_BOOT) == LOW) {
    if (!since) since = millis();
    else if (millis() - since > 3000) restartIntoSetup();
  } else since = 0;
}

// One tap = one press (the finger must lift before the next).
static bool tapped(int& x, int& y) {
  static bool down = false;
  static uint32_t upSince = 0;
  lgfx::touch_point_t p;
  const bool now = tft->getTouch(&p, 1) > 0;
  if (!now) {
    if (down && !upSince) upSince = millis();
    if (down && millis() - upSince > 40) down = false;
    return false;
  }
  upSince = 0;
  if (down) return false;
  down = true; x = p.x; y = p.y;
  return true;
}
static bool inside(int x, int y, int bx, int by, int bw, int bh) { return x >= bx && x < bx + bw && y >= by && y < by + bh; }

// ---------------------------------------------------------------- website calls
static NetworkClientSecure tls;
static HTTPClient http;

static int api(const char* method, const String& path, const String& body, std::string& out) {
  out.clear();
  if (WiFi.status() != WL_CONNECTED) return -1;
  int code = -1;
  for (int attempt = 0; attempt < 2 && code < 0; ++attempt) {   // a kept-open connection may have gone stale
    if (!http.begin(tls, cfg.server + path)) return -1;
    http.setReuse(true);
    http.setTimeout(10000);
    http.addHeader("Content-Type", "application/json");
    if (cfg.token.length()) http.addHeader("Authorization", "Bearer " + cfg.token);
    code = http.sendRequest(method, body);
    if (code > 0) out = http.getString().c_str();
    http.end();
    if (code < 0) tls.stop();
  }
  return code;
}

static String field(const std::string& json, const char* key) {
  std::string v;
  return kqcs::jsonGetString(json, key, v) ? String(v.c_str()) : String();
}

static String jsonQuote(const String& s) {
  String o = "\"";
  for (size_t i = 0; i < s.length(); ++i) {
    const char c = s[i];
    if (c == '"' || c == '\\') o += '\\';
    if ((uint8_t)c >= 32) o += c;
  }
  return o + "\"";
}

// ---------------------------------------------------------------- screens
static const char* KEYS[12] = { "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "<" };

static void drawAmount() {
  tft->fillRect(8, 34, 224, 56, TFT_WHITE);
  text((amount.length() ? amount : String("0")) + " SAR", 120, 62, 4, TFT_BLACK, TFT_WHITE);
}

static void drawKeypad() {
  state = KEYPAD;
  tft->fillScreen(TFT_BLACK);
  text(cfg.merchant.length() && isAscii(cfg.merchant) ? cfg.merchant : String("KQCs"), 120, 16, 2, TFT_WHITE, TFT_BLACK);
  drawAmount();
  for (int i = 0; i < 12; ++i) button(8 + (i % 3) * 76, 96 + (i / 3) * 44, 72, 40, KEYS[i], TFT_DARKGREY, TFT_WHITE, 3);
  button(8, 274, 224, 42, "CHARGE", TFT_DARKGREEN, TFT_WHITE, 3);
}

static void showResult(const String& title, const String& line1, const String& line2, uint32_t bg, bool canUndo) {
  state = RESULT;
  resultAt = millis();
  nfc.clear();
  message(title, line1, line2, bg);
  if (canUndo) button(8, 222, 224, 40, "Undo this charge", TFT_DARKGREY, TFT_WHITE, 2);
  button(8, 272, 224, 42, "Next customer", TFT_WHITE, TFT_BLACK, 2);
}

static void signedOut() {
  cfg.token = ""; saveText("token", "");
  lastTxId = "";
  showResult("Signed out", "Hold BOOT 3 seconds", "and sign in again", TFT_MAROON, false);
}

static void startCharge() {
  if (amount.toFloat() <= 0) return;
  message("Wait...", "Creating payment link");
  std::string res;
  const int code = api("POST", "/api/terminal/charge", "{\"amount\":" + jsonQuote(amount) + "}", res);
  if (code == 401) { signedOut(); return; }
  const String url = field(res, "url");
  chargeId = field(res, "id");
  long seconds = 180;
  kqcs::jsonGetLong(res, "seconds", seconds);
  lastTxId = "";
  if (code != 200 || !url.length()) { showResult("Not sent", "No link was created.", "Check Wi-Fi and try again", TFT_MAROON, false); return; }

  chargeAmount = amount;
  const St25dv::Result written = nfc.writeUrl(url.c_str());
  if (written != St25dv::WRITTEN) nfc.clear();   // never leave an older link on the tag
  state = WAITING;
  deadline = millis() + (uint32_t)seconds * 1000;
  lastPoll = millis();
  tft->fillScreen(TFT_WHITE);
  text(chargeAmount + " SAR", 120, 18, 3, TFT_BLACK, TFT_WHITE);
  text(written == St25dv::WRITTEN ? "Tap or scan to pay" : "Scan to pay", 120, 44, 2, TFT_BLACK, TFT_WHITE);
  tft->qrcode(url.c_str(), 20, 58, 200, 5, true);
  button(8, 272, 224, 42, "Cancel", TFT_MAROON, TFT_WHITE, 2);
}

// Poll (GET) or cancel (DELETE). The website's answer is the truth, also when the customer paid a moment before.
static void checkCharge(bool cancel) {
  std::string res;
  const int code = api(cancel ? "DELETE" : "GET", "/api/terminal/charge/" + chargeId, "", res);
  if (code == 401) { signedOut(); return; }
  const String status = code == 200 ? field(res, "status") : String();
  const bool timedOut = (int32_t)(millis() - deadline) >= 0;
  if (status == "PAID") {
    lastTxId = field(res, "txId");
    const String guest = field(res, "guest");
    showResult("APPROVED", chargeAmount + " SAR received", isAscii(guest) ? guest : String(), TFT_DARKGREEN, lastTxId.length() > 0);
    amount = "";
  } else if (status == "CANCELLED") {
    showResult(cancel ? "Cancelled" : "Expired", "Nothing was charged", "", TFT_MAROON, false);
  } else if (cancel || (timedOut && (int32_t)(millis() - deadline) > 10000)) {
    // Couldn't reach the website: never claim "not paid" when we don't know.
    showResult("UNKNOWN", "No connection.", "Check History before retrying", TFT_ORANGE, false);
  }
}

static void undo() {
  message("Wait...", "Undoing");
  std::string res;
  const int code = api("POST", "/api/terminal/undo", "{\"txId\":" + jsonQuote(lastTxId) + "}", res);
  if (code == 401) { signedOut(); return; }
  lastTxId = "";
  const String err = field(res, "error");
  if (code == 200) showResult("Undone", "The charge was returned", "", TFT_NAVY, false);
  else showResult("Not undone", err.length() ? err.substring(0, 38) : String("No connection"), "Check History", TFT_MAROON, false);
}

// ---------------------------------------------------------------- set-up page (opened from a phone)
static WebServer web(80);
static DNSServer dns;
static String networks;

static String esc(const String& s) {
  String o = s;
  o.replace("&", "&amp;"); o.replace("\"", "&quot;"); o.replace("<", "&lt;"); o.replace(">", "&gt;");
  return o;
}

static String option(const String& value, const String& label, bool on) {
  return "<option value=\"" + value + "\"" + (on ? " selected" : "") + ">" + label + "</option>";
}

static void page() {
  String h = F("<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><title>KQCs set-up</title>"
               "<style>body{font:16px sans-serif;max-width:26rem;margin:auto;padding:1rem}input,select,button{width:100%;box-sizing:border-box;font:inherit;padding:.6rem;margin:.2rem 0 .8rem}button{background:#222;color:#fff;border:0;border-radius:.5rem}</style>"
               "<h2>KQCs cashier set-up</h2><form method=post action=/save>");
  h += "Wi-Fi name (2.4 GHz)<input name=ssid required list=n value=\"" + esc(cfg.ssid) + "\"><datalist id=n>" + networks + "</datalist>";
  h += F("Wi-Fi password<input name=wpass type=password placeholder='leave empty to keep'>");
  h += "Website address<input name=server type=url required placeholder=\"https://your-domain.com\" value=\"" + esc(cfg.server) + "\">";
  h += "Merchant ID<input name=mid required autocapitalize=off value=\"" + esc(cfg.merchantId) + "\">";
  h += F("Merchant password<input name=mpass type=password placeholder='leave empty to stay signed in'>"
         "<details><summary>Screen looks wrong?</summary>Display chip<select name=panel>");
  h += option("st", "ST7789", cfg.st7789) + option("ili", "ILI9341", !cfg.st7789);
  h += F("</select>Colours inverted<select name=inv>");
  h += option("-1", "Automatic", cfg.invert < 0) + option("1", "On", cfg.invert == 1) + option("0", "Off", cfg.invert == 0);
  h += F("</select>Upside down<select name=rot>");
  h += option("0", "No", cfg.rot == 0) + option("2", "Yes", cfg.rot == 2);
  h += F("</select>Red and blue<select name=rgb>");
  h += option("0", "Normal", !cfg.rgbSwap) + option("1", "Swapped", cfg.rgbSwap);
  h += F("</select>Mirror<select name=mir>");
  h += option("0", "No", !cfg.mirror) + option("1", "Yes", cfg.mirror);
  h += F("</select>Touch<select name=recal><option value=0>Keep calibration</option><option value=1>Calibrate again</option></select></details>"
         "<button>Save and restart</button></form>");
  web.send(200, "text/html; charset=utf-8", h);
}

static void save() {
  String ssid = web.arg("ssid"), server = web.arg("server"), mid = web.arg("mid");
  server.trim(); mid.trim();
  while (server.endsWith("/")) server.remove(server.length() - 1);
  if (!server.startsWith("https://") || !ssid.length() || !mid.length()) { web.send(400, "text/plain", "The website address must start with https:// and no field may be empty."); return; }
  const bool sameAccount = server == cfg.server && mid == cfg.merchantId;
  if (!web.arg("mpass").length() && !(sameAccount && cfg.token.length())) { web.send(400, "text/plain", "Enter the merchant password."); return; }
  const bool st = web.arg("panel") == "st", mir = web.arg("mir") == "1";
  const int rot = web.arg("rot").toInt();
  const bool recalibrate = web.arg("recal") == "1" || st != cfg.st7789 || mir != cfg.mirror || rot != cfg.rot;

  prefs.begin("kqcsc", false);
  if (web.arg("wpass").length() || ssid != cfg.ssid) prefs.putString("wpass", web.arg("wpass"));
  prefs.putString("ssid", ssid); prefs.putString("server", server); prefs.putString("mid", mid);
  if (web.arg("mpass").length()) { prefs.putString("mpass", web.arg("mpass")); prefs.putString("token", ""); }
  prefs.putBool("st", st); prefs.putInt("inv", web.arg("inv").toInt()); prefs.putInt("rot", rot);
  prefs.putBool("rgb", web.arg("rgb") == "1"); prefs.putBool("mir", mir);
  if (recalibrate) prefs.remove("cal");
  prefs.putBool("setup", false);
  prefs.end();
  web.send(200, "text/html", "<meta name=viewport content='width=device-width'><h3>Saved. The terminal is restarting; watch its screen.</h3>");
  delay(800);
  ESP.restart();
}

static void setupMode() {   // never returns: saving restarts the board
  nfc.clear();
  message("Set-up", "Searching for Wi-Fi...");
  WiFi.mode(WIFI_AP_STA);
  const int n = WiFi.scanNetworks();
  for (int i = 0; i < n && i < 20; ++i) networks += "<option value=\"" + esc(WiFi.SSID(i)) + "\">";

  uint8_t mac[6]; WiFi.macAddress(mac);
  char name[24], pass[12];
  snprintf(name, sizeof(name), "KQCs-Cashier-%02X%02X", mac[4], mac[5]);
  snprintf(pass, sizeof(pass), "%08lu", (unsigned long)(esp_random() % 100000000UL));
  WiFi.softAP(name, pass);
  Serial.printf("Set-up Wi-Fi: %s  password: %s  page: http://192.168.4.1\n", name, pass);   // in case the screen is unreadable
  dns.start(53, "*", WiFi.softAPIP());
  web.on("/", HTTP_GET, page);
  web.on("/save", HTTP_POST, save);
  web.onNotFound([]() { web.sendHeader("Location", "http://192.168.4.1/"); web.send(302, "text/plain", ""); });
  web.begin();

  tft->fillScreen(TFT_WHITE);
  text("Set up from your phone", 120, 14, 2, TFT_BLACK, TFT_WHITE);
  text("1. Scan to join this Wi-Fi", 120, 36, 1, TFT_BLACK, TFT_WHITE);
  const String join = String("WIFI:T:WPA;S:") + name + ";P:" + pass + ";;";
  tft->qrcode(join.c_str(), 30, 46, 180, 3, true);
  text(name, 120, 240, 2, TFT_BLACK, TFT_WHITE);
  text(String("Password: ") + pass, 120, 264, 2, TFT_BLACK, TFT_WHITE);
  text("2. Open http://192.168.4.1", 120, 290, 1, TFT_BLACK, TFT_WHITE);
  if (cfg.token.length()) text("Press BOOT to leave set-up", 120, 308, 1, TFT_DARKGREY, TFT_WHITE);

  while (digitalRead(PIN_BOOT) == LOW) delay(20);
  for (;;) {
    dns.processNextRequest();
    web.handleClient();
    if (cfg.token.length() && digitalRead(PIN_BOOT) == LOW) { prefs.begin("kqcsc", false); prefs.putBool("setup", false); prefs.end(); ESP.restart(); }
    delay(2);
  }
}

// ---------------------------------------------------------------- start-up
static void waitForBootHold(const String& title, const String& line1) {
  message(title, line1, "Hold BOOT 3 s for set-up", TFT_MAROON);
  const uint32_t t0 = millis();
  while (millis() - t0 < 15000) { checkBootButton(); delay(50); }
  ESP.restart();   // try again by itself (router may just be slow to come back)
}

static void calibrate() {
  message("Touch set-up", "Tap the screen to start", "(hold BOOT for Wi-Fi set-up)");
  lgfx::touch_point_t p;
  while (tft->getTouchRaw(&p, 1) == 0) { checkBootButton(); delay(30); }
  while (tft->getTouchRaw(&p, 1) != 0) delay(30);
  tft->fillScreen(TFT_BLACK);
  text("Touch the arrows", 120, 160, 2, TFT_WHITE, TFT_BLACK);
  tft->calibrateTouch(cfg.cal, TFT_WHITE, TFT_BLACK, 20);
  prefs.begin("kqcsc", false); prefs.putBytes("cal", cfg.cal, sizeof(cfg.cal)); prefs.end();
  cfg.calibrated = true;
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BOOT, INPUT_PULLUP);
  loadCfg();
  tft = new LGFX(cfg);
  tft->init();
  tft->setRotation(cfg.rot | (cfg.mirror ? 4 : 0));
  tft->setBrightness(255);
  tft->setTextWrap(false);
  nfc.begin(NFC_SDA, NFC_SCL);
  nfc.clear();

  prefs.begin("kqcsc", false);
  const bool wantSetup = prefs.getBool("setup", false);
  prefs.end();
  if (wantSetup || !cfg.ssid.length() || !cfg.server.length() || (!cfg.token.length() && !cfg.merchantPass.length())) setupMode();

  if (!cfg.calibrated) calibrate();
  tft->setTouchCalibrate(cfg.cal);

  message("Connecting", cfg.ssid);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(cfg.ssid.c_str(), cfg.wifiPass.c_str());
  const uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) { checkBootButton(); delay(100); }
  if (WiFi.status() != WL_CONNECTED) waitForBootHold("No Wi-Fi", "Check the name and password");
  configTime(0, 0, "pool.ntp.org");
  tls.setCACertBundle(caStart, caEnd - caStart);

  if (!cfg.token.length()) {
    message("Signing in", cfg.server);
    std::string res;
    const int code = api("POST", "/api/terminal/login", "{\"restaurantId\":" + jsonQuote(cfg.merchantId) + ",\"pin\":" + jsonQuote(cfg.merchantPass) + "}", res);
    if (code != 200 || !field(res, "token").length()) {
      if (code == 401 || code == 403) saveText("mpass", "");   // wrong password: ask again in set-up
      const String err = field(res, "error");
      waitForBootHold("Sign-in failed", err.length() ? err.substring(0, 38) : String("Website not reachable"));
    }
    cfg.token = field(res, "token"); cfg.merchant = field(res, "merchant");
    saveText("token", cfg.token); saveText("mname", cfg.merchant);
    cfg.merchantPass = ""; saveText("mpass", "");              // the password is not kept
  }
  drawKeypad();
}

void loop() {
  checkBootButton();
  int x = 0, y = 0;
  const bool tap = tapped(x, y);

  if (state == KEYPAD && tap) {
    if (inside(x, y, 8, 274, 224, 42)) { startCharge(); return; }
    for (int i = 0; i < 12; ++i) {
      if (!inside(x, y, 8 + (i % 3) * 76, 96 + (i / 3) * 44, 72, 40)) continue;
      const String k = KEYS[i];
      const int dot = amount.indexOf('.');
      if (k == "<") { if (amount.length()) amount.remove(amount.length() - 1); }
      else if (k == ".") { if (dot < 0) amount += amount.length() ? "." : "0."; }
      else if (dot >= 0) { if (amount.length() - dot <= 2) amount += k; }
      else if (amount == "0") amount = k;
      else if (amount.length() < 5) amount += k;
      drawAmount();
    }
  } else if (state == WAITING) {
    if (tap && inside(x, y, 8, 272, 224, 42)) { checkCharge(true); return; }
    if (millis() - lastPoll > 2000) { checkCharge(false); lastPoll = millis(); }
  } else if (state == RESULT) {
    if (tap && lastTxId.length() && inside(x, y, 8, 222, 224, 40)) { undo(); return; }
    if ((tap && inside(x, y, 8, 272, 224, 42)) || millis() - resultAt > 60000) {   // never leave a name on screen
      if (cfg.token.length()) drawKeypad();
    }
  }
  delay(10);
}
