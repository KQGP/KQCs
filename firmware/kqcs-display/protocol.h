// KQCs display: protocol helpers. Plain C++ (no Arduino code) so they can be tested on a PC.
#pragma once
#include <stdint.h>
#include <string.h>
#include <string>
#include <vector>

namespace kqcs {

// ---- reading values from the one-line JSON the website sends, e.g. {"cmd":"show","seq":3,"bmp":"...","url":"https://..."} ----
inline bool jsonGetString(const std::string& line, const char* key, std::string& out) {
  const std::string needle = std::string("\"") + key + "\"";
  size_t p = line.find(needle);
  while (p != std::string::npos) {
    size_t q = p + needle.size();
    while (q < line.size() && line[q] == ' ') q++;
    if (q < line.size() && line[q] == ':') {          // a real key (not text that happens to match)
      q++;
      while (q < line.size() && line[q] == ' ') q++;
      if (q < line.size() && line[q] == '"') {
        std::string v;
        size_t e = q + 1;
        while (e < line.size() && line[e] != '"') {
          if (line[e] == '\\' && e + 1 < line.size()) { v.push_back(line[e + 1]); e += 2; }
          else v.push_back(line[e++]);
        }
        if (e >= line.size()) return false;           // unterminated string
        out = v;
        return true;
      }
    }
    p = line.find(needle, p + 1);
  }
  return false;
}

inline bool jsonGetLong(const std::string& line, const char* key, long& out) {
  const std::string needle = std::string("\"") + key + "\"";
  size_t p = line.find(needle);
  while (p != std::string::npos) {
    size_t q = p + needle.size();
    while (q < line.size() && line[q] == ' ') q++;
    if (q < line.size() && line[q] == ':') {
      q++;
      while (q < line.size() && line[q] == ' ') q++;
      bool neg = false;
      if (q < line.size() && line[q] == '-') { neg = true; q++; }
      if (q < line.size() && line[q] >= '0' && line[q] <= '9') {
        long v = 0;
        while (q < line.size() && line[q] >= '0' && line[q] <= '9') { v = v * 10 + (line[q] - '0'); q++; }
        out = neg ? -v : v;
        return true;
      }
    }
    p = line.find(needle, p + 1);
  }
  return false;
}

// ---- base64 (the bitmap travels as text so the serial line stays readable and safe) ----
inline int b64value(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+' || c == '-') return 62;
  if (c == '/' || c == '_') return 63;
  return -1;
}

inline bool base64Decode(const std::string& in, std::vector<uint8_t>& out) {
  out.clear();
  out.reserve(in.size() * 3 / 4 + 3);
  uint32_t acc = 0;
  int bits = 0;
  for (size_t i = 0; i < in.size(); ++i) {
    const char c = in[i];
    if (c == '=') break;
    if (c == '\r' || c == '\n' || c == ' ') continue;
    const int v = b64value(c);
    if (v < 0) return false;
    acc = (acc << 6) | (uint32_t)v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back((uint8_t)((acc >> bits) & 0xFF));
      acc &= (1u << bits) - 1;
    }
  }
  return true;
}

// ---- NFC Forum NDEF "URI" record, wrapped in a Type-5 tag TLV: 03 <length> <record> FE ----
inline bool buildNdefUriTlv(const std::string& url, std::vector<uint8_t>& out) {
  out.clear();
  if (url.empty() || url.size() > 1500) return false;
  static const struct { const char* prefix; uint8_t code; } kPrefixes[] = {
    { "http://www.", 0x01 }, { "https://www.", 0x02 }, { "http://", 0x03 }, { "https://", 0x04 }
  };
  uint8_t code = 0x00;                                 // 0x00 = no abbreviation
  std::string rest = url;
  for (size_t i = 0; i < 4; ++i) {
    const size_t n = strlen(kPrefixes[i].prefix);
    if (url.compare(0, n, kPrefixes[i].prefix) == 0) { code = kPrefixes[i].code; rest = url.substr(n); break; }
  }
  const size_t payload = 1 + rest.size();              // identifier code + the rest of the address
  std::vector<uint8_t> msg;
  if (payload <= 255) {                                // short record
    msg.push_back(0xD1);                               // MB ME SR, type = well-known
    msg.push_back(0x01);                               // type length
    msg.push_back((uint8_t)payload);
  } else {                                             // long record (4-byte length)
    msg.push_back(0xC1);                               // MB ME, type = well-known
    msg.push_back(0x01);
    msg.push_back((uint8_t)(payload >> 24)); msg.push_back((uint8_t)(payload >> 16));
    msg.push_back((uint8_t)(payload >> 8));  msg.push_back((uint8_t)payload);
  }
  msg.push_back('U');
  msg.push_back(code);
  msg.insert(msg.end(), rest.begin(), rest.end());

  out.push_back(0x03);                                 // NDEF message TLV
  if (msg.size() < 255) out.push_back((uint8_t)msg.size());
  else { out.push_back(0xFF); out.push_back((uint8_t)(msg.size() >> 8)); out.push_back((uint8_t)msg.size()); }
  out.insert(out.end(), msg.begin(), msg.end());
  out.push_back(0xFE);                                 // terminator
  return true;
}

// Undo the page's picture packing: run-length coding of each row XORed with the row above.
inline bool unpackRows(const std::vector<uint8_t>& in, size_t rowBytes, size_t need, std::vector<uint8_t>& out) {
  out.clear();
  out.reserve(need);
  for (size_t i = 0; i < in.size();) {
    const uint8_t n = in[i++];
    const size_t count = n < 128 ? (size_t)n + 1 : (size_t)257 - n;
    if (n == 128 || out.size() + count > need || i + (n < 128 ? count : 1) > in.size()) return false;
    if (n < 128) { out.insert(out.end(), in.begin() + i, in.begin() + i + count); i += count; }
    else out.insert(out.end(), count, in[i++]);
  }
  for (size_t i = rowBytes; i < out.size(); ++i) out[i] ^= out[i - rowBytes];
  return out.size() == need;
}

}  // namespace kqcs
