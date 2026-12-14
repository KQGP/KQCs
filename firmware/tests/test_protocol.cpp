// Build & run on a PC:  g++ -std=c++11 -Wall -Wextra -I ../kqcs-display test_protocol.cpp -o test_protocol && ./test_protocol [cmd-file expected-hash]
#include <stdio.h>
#include <stdlib.h>
#include <fstream>
#include <iostream>
#include "protocol.h"

static int failed = 0;
#define CHECK(name, cond) do { bool ok_ = (cond); if (!ok_) failed++; printf("%s %s\n", ok_ ? "PASS" : "FAIL", name); } while (0)

static std::string hex(const std::vector<uint8_t>& v) { std::string s; char b[4]; for (size_t i = 0; i < v.size(); ++i) { snprintf(b, sizeof b, "%02X", v[i]); s += b; if (i + 1 < v.size()) s += ' '; } return s; }
static uint32_t fnv1a(const std::vector<uint8_t>& v) { uint32_t h = 2166136261u; for (size_t i = 0; i < v.size(); ++i) { h ^= v[i]; h *= 16777619u; } return h; }

int main(int argc, char** argv) {
  using namespace kqcs;
  std::string s; long n = 0;

  // ---- JSON ----
  const std::string l1 = "{\"cmd\":\"show\",\"seq\":42,\"url\":\"https://a.test/pass/x.y-z\"}";
  CHECK("json: string", jsonGetString(l1, "cmd", s) && s == "show");
  CHECK("json: url", jsonGetString(l1, "url", s) && s == "https://a.test/pass/x.y-z");
  CHECK("json: number", jsonGetLong(l1, "seq", n) && n == 42);
  CHECK("json: spaces allowed", jsonGetString("{ \"cmd\" : \"hello\" }", "cmd", s) && s == "hello");
  CHECK("json: missing key", !jsonGetString(l1, "bmp", s) && !jsonGetLong(l1, "nope", n));
  CHECK("json: text that looks like a key is ignored", jsonGetString("{\"note\":\"cmd\",\"cmd\":\"clear\"}", "cmd", s) && s == "clear");
  CHECK("json: unterminated string rejected", !jsonGetString("{\"cmd\":\"sho", "cmd", s));
  CHECK("json: negative number", jsonGetLong("{\"seq\":-5}", "seq", n) && n == -5);

  // ---- base64 ----
  std::vector<uint8_t> b;
  CHECK("base64: Man", base64Decode("TWFu", b) && hex(b) == "4D 61 6E");
  CHECK("base64: padding 1", base64Decode("TWE=", b) && hex(b) == "4D 61");
  CHECK("base64: padding 2", base64Decode("TQ==", b) && hex(b) == "4D");
  CHECK("base64: all byte values round trip", [&] {
    std::string enc; const char* A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::vector<uint8_t> src; for (int i = 0; i < 256; ++i) src.push_back((uint8_t)i);
    for (size_t i = 0; i < src.size(); i += 3) {
      uint32_t v = src[i] << 16 | (i + 1 < src.size() ? src[i + 1] << 8 : 0) | (i + 2 < src.size() ? src[i + 2] : 0);
      enc += A[v >> 18 & 63]; enc += A[v >> 12 & 63]; enc += i + 1 < src.size() ? A[v >> 6 & 63] : '='; enc += i + 2 < src.size() ? A[v & 63] : '=';
    }
    return base64Decode(enc, b) && b == src; }());
  CHECK("base64: bad character rejected", !base64Decode("TW#u", b));

  // ---- NDEF (expected bytes worked out from the NFC Forum URI record spec) ----
  std::vector<uint8_t> t;
  CHECK("ndef: https://example.com", buildNdefUriTlv("https://example.com", t) &&
        hex(t) == "03 10 D1 01 0C 55 04 65 78 61 6D 70 6C 65 2E 63 6F 6D FE");
  CHECK("ndef: https://www. prefix", buildNdefUriTlv("https://www.a.b/c", t) && hex(t) == "03 0A D1 01 06 55 02 61 2E 62 2F 63 FE" ? true : (printf("   got %s\n", hex(t).c_str()), false));
  CHECK("ndef: http://", buildNdefUriTlv("http://x", t) && hex(t) == "03 06 D1 01 02 55 03 78 FE" ? true : (printf("   got %s\n", hex(t).c_str()), false));
  CHECK("ndef: no abbreviation", buildNdefUriTlv("tel:+1", t) && hex(t) == "03 0B D1 01 07 55 00 74 65 6C 3A 2B 31 FE" ? true : (printf("   got %s\n", hex(t).c_str()), false));
  const std::string typical = "https://kqcs-demo.vercel.app/pass/" + std::string(165, 'a');  // a real card link is about this long
  CHECK("ndef: typical card link (short record, 1-byte length)", buildNdefUriTlv(typical, t) && t[0] == 0x03 && t[2] == 0xD1 && t.back() == 0xFE && t[1] == t.size() - 3);
  const std::string longUrl = "https://x.test/" + std::string(300, 'b');
  CHECK("ndef: long link uses a long record and 3-byte TLV length", buildNdefUriTlv(longUrl, t) && t[0] == 0x03 && t[1] == 0xFF && t[4] == 0xC1 && t.back() == 0xFE &&
        (size_t)((t[2] << 8) | t[3]) == t.size() - 5);
  CHECK("ndef: empty / absurd links rejected", !buildNdefUriTlv("", t) && !buildNdefUriTlv(std::string(2000, 'z'), t));

  // ---- a line produced by the website's TypeScript code ----
  if (argc >= 3) {
    std::ifstream f(argv[1]); std::string line; std::getline(f, line);
    std::string b64, cmd, url;
    CHECK("website line: command and link", jsonGetString(line, "cmd", cmd) && cmd == "show" && jsonGetString(line, "url", url) && jsonGetLong(line, "seq", n) && n == 7);
    CHECK("website line: picture is exactly 320x240 bits", jsonGetString(line, "bmp", b64) && base64Decode(b64, b) && b.size() == 9600);
    char got[16]; snprintf(got, sizeof got, "%08x", fnv1a(b));
    CHECK("website line: picture bytes identical to what the browser packed", std::string(got) == argv[2] ? true : (printf("   got %s expected %s\n", got, argv[2]), false));
  }
  printf(failed ? "\n%d CHECK(S) FAILED\n" : "\nAll checks passed\n", failed);
  return failed ? 1 : 0;
}
