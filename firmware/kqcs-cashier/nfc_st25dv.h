// ST25DV16K dynamic NFC tag over I2C: stores one NDEF "open this link" record that phones read by tapping.
#pragma once
#include <Arduino.h>
#include <Wire.h>
#include "protocol.h"

class St25dv {
 public:
  enum Result { WRITTEN, NO_CHIP, TOO_LONG, ERROR };

  bool begin(int sda, int scl) {
    Wire.begin(sda, scl, 400000);
    present = probe(ADDR_USER);
    return present;
  }
  bool isPresent() const { return present; }

  Result writeUrl(const std::string& url) {
    if (!present) return NO_CHIP;
    std::vector<uint8_t> tlv;
    if (!kqcs::buildNdefUriTlv(url, tlv) || tlv.size() > 1800) return TOO_LONG;
    return store(tlv);
  }

  Result clear() {                                      // an empty NDEF message: phones show nothing
    if (!present) return NO_CHIP;
    uint8_t start = 0;
    if (!capabilityLength(start)) return ERROR;
    uint8_t head[3];
    if (!readBytes(start, head, 3)) return ERROR;
    static const uint8_t empty[3] = { 0x03, 0x00, 0xFE };
    if (head[0] == empty[0] && head[1] == empty[1] && head[2] == empty[2] && lastLen == 0) return WRITTEN;

    // Work out how many bytes the previous NDEF TLV occupied so no leftover guest URL stays in memory.
    size_t wipeLen = lastLen;
    if (wipeLen < 3 && head[0] == 0x03) {
      if (head[1] < 0xFF) wipeLen = (size_t)head[1] + 3;
      else if (head[1] == 0xFF) {
        uint8_t ext[2];
        if (readBytes(start + 2, ext, 2)) wipeLen = ((size_t)ext[0] << 8 | ext[1]) + 5;
      }
    }
    if (wipeLen > 1800) wipeLen = 1800;
    if (wipeLen < 3) wipeLen = 3;

    std::vector<uint8_t> buf(wipeLen, 0x00);
    buf[0] = empty[0]; buf[1] = empty[1]; buf[2] = empty[2];
    if (!writeBytes(start, buf.data(), buf.size())) return ERROR;
    uint8_t back[3];
    if (!readBytes(start, back, 3)) return ERROR;
    if (back[0] != empty[0] || back[1] != empty[1] || back[2] != empty[2]) return ERROR;
    lastLen = 0;
    return WRITTEN;
  }

 private:
  static const uint8_t ADDR_USER = 0x53;               // user memory (E1 = E2 = 0)
  bool present = false;
  size_t lastLen = 0;

  bool probe(uint8_t addr) { Wire.beginTransmission(addr); return Wire.endTransmission() == 0; }

  bool writeBytes(uint16_t addr, const uint8_t* d, size_t n) {
    while (n) {
      size_t chunk = 16 - (addr % 16);                  // stay inside a 16-byte row
      if (chunk > n) chunk = n;
      Wire.beginTransmission(ADDR_USER);
      Wire.write((uint8_t)(addr >> 8));
      Wire.write((uint8_t)(addr & 0xFF));
      Wire.write(d, chunk);
      if (Wire.endTransmission() != 0) return false;
      const uint32_t t0 = millis();                     // wait for the internal write cycle (the chip answers again when done)
      for (;;) {
        Wire.beginTransmission(ADDR_USER);
        if (Wire.endTransmission() == 0) break;
        if (millis() - t0 > 30) return false;
        delay(1);
      }
      addr += chunk; d += chunk; n -= chunk;
    }
    return true;
  }

  bool readBytes(uint16_t addr, uint8_t* d, size_t n) {
    while (n) {
      const size_t chunk = n > 32 ? 32 : n;
      Wire.beginTransmission(ADDR_USER);
      Wire.write((uint8_t)(addr >> 8));
      Wire.write((uint8_t)(addr & 0xFF));
      if (Wire.endTransmission(false) != 0) return false;
      if (Wire.requestFrom((int)ADDR_USER, (int)chunk) != (int)chunk) return false;
      for (size_t i = 0; i < chunk; ++i) d[i] = (uint8_t)Wire.read();
      addr += chunk; d += chunk; n -= chunk;
    }
    return true;
  }

  // Phones expect a "Capability Container" at the start of the memory. ST programs it at the factory;
  // we only write one if it is missing. E1 = 4-byte form, E2 = 8-byte form (memories over 2040 bytes).
  bool capabilityLength(uint8_t& len) {
    uint8_t cc[8];
    if (!readBytes(0, cc, 8)) return false;
    if (cc[0] == 0xE1) { len = 4; return true; }
    if (cc[0] == 0xE2) { len = 8; return true; }
    static const uint8_t standard[8] = { 0xE2, 0x40, 0x00, 0x01, 0x00, 0x00, 0x01, 0x00 };  // 2 KB, read/write
    if (!writeBytes(0, standard, 8)) return false;
    len = 8;
    return true;
  }

  Result store(const std::vector<uint8_t>& tlv) {
    uint8_t start = 0;
    if (!capabilityLength(start)) return ERROR;
    if (!writeBytes(start, tlv.data(), tlv.size())) return ERROR;
    std::vector<uint8_t> back(tlv.size());               // read it back to be sure
    if (!readBytes(start, back.data(), back.size())) return ERROR;
    if (back != tlv) return ERROR;
    lastLen = tlv.size();
    return WRITTEN;
  }
};
