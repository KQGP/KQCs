# KQCs card display + NFC (ESP32)

Shows the selected card on an upright **240 x 320** screen: **KQCs** and the customer's details on top, the QR code below, so the customer can scan it or photograph it,
and (optionally) writes the card link to an **ST25DV16K** NFC tag so a phone can tap to open it.

**Status:** the protocol and NFC encoding are tested on a PC (`firmware/tests`). The screen and I2C parts have **not** been run on real
hardware by me, so expect to adjust a pin or two on first start.

## How it works
1. In the website, the browser draws the whole screen (KQCs, name, room, balance, expiry, QR; Arabic works) as a 240x320 black-and-white picture.
2. It sends that picture to the ESP32 over USB (one text line, 921600 baud). The ESP32 shows it.
3. If an ST25DV16K is connected, the ESP32 also writes the card link into the tag.
4. The board answers `hello` with `{"device":"KQCS-DISPLAY", ...}`. That is how the website knows it is the right device.

The website finds the board **by itself**: the first time you press *Connect display* the browser asks permission (browsers require
that once, no website can skip it). After that, it reconnects automatically on page load and whenever the cable is plugged in.
Works in Chrome or Edge on a PC (Web Serial is not available in Safari/Firefox or on phones). Close the Arduino Serial Monitor first: only one program can use the port.

## What you need
- ESP32 board with a built-in 240x320 (mounted upright) screen. The sketch is preset for the common **ESP32-2432S028R "Cheap Yellow Display" (CYD)**.
  Other boards: edit the pins in the `CUSTOM` block at the top of `kqcs-display.ino`.
- Optional: ST25DV16K breakout (I2C) with its antenna.

## Flash it (Arduino IDE)
1. Install the ESP32 board package (Espressif, via Boards Manager). Select board **ESP32 Dev Module**.
2. Library Manager -> install **LovyanGFX** (by lovyan03).
3. Open `firmware/kqcs-display/kqcs-display.ino` (keep the `.h` files next to it) -> Upload.
4. The screen shows **KQCs / Ready for the next card**.

## If the screen looks wrong (reversed letters, scrambled pixels, wrong colours)
You do **not** need to re-flash. In the website: sidebar -> *Card display* -> **Display setup**. Press **Show test pattern**: the big **F** must read normally, the colour boxes must match their letters, and the grid at the bottom must be clean. Then change the settings and press **Save and restart display**.

| What you see | Change |
|---|---|
| Letters reversed / mirrored | Tick **Mirror** |
| Scrambled pixels in part of the screen, or the picture is garbage | Switch **Display chip** (ST7789 <-> ILI9341). Boards with two USB ports are usually ST7789 |
| White looks black and black looks white | **Colours inverted**: On / Off |
| Red and blue swapped | Tick **Swap red and blue** |
| Upside down or sideways | **Rotation** |

The settings are saved in the board, so they survive power-offs. The pin numbers (SPI and backlight) are the only things still set in the code: if the screen stays completely dark, check them against your board's documentation.

## NFC wiring (ST25DV16K -> ESP32)
| ST25DV | ESP32 |
|---|---|
| VCC | 3.3 V |
| GND | GND |
| SDA | `NFC_SDA` (CYD connector CN1: GPIO 27) |
| SCL | `NFC_SCL` (CYD connector CN1: GPIO 22) |
| LPD, E0, E1 | GND (I2C address 0x53) |
Check your board's pin labels: do not use GPIO 21 on the CYD (it is the screen backlight).
The screen's idle text shows **NFC tag ready** (green) when the tag answers. ST programs the tag's capability header at the factory; the sketch only
writes one if it is missing. You can check the result with ST's free "ST25 NFC Tap" phone app.

## Commands (one JSON line each; the website sends them)
`{"cmd":"hello","seq":1}` -> identity. `{"cmd":"show","seq":2,"bmp":"<base64, 9600 bytes>","url":"https://..."}` -> draw + write tag.
`{"cmd":"nfc","url":"..."}` -> tag only. `{"cmd":"clear"}` -> idle screen and empty tag.
`{"cmd":"test"}` -> test pattern. `{"cmd":"getconfig"}` / `{"cmd":"config","panel":"st7789","invert":-1,"rgb":0,"rot":0,"mirror":0}` -> read / save display settings (the board restarts).
Privacy: the website clears the screen when you close the card and after 5 minutes.

## Troubleshooting
- *Not detected:* use *My device is not listed* (shows every port), close other programs that hold the port, try another USB cable (some are charge-only).
- *"Port is in use":* close other tabs of the site and the Serial Monitor.
- *NFC "error":* the tag may be write-protected (ST25DV has an I2C password feature) or not wired; the screen still works.

## Tap-to-pay between two phones
A website cannot make a phone act as an NFC card (that needs a native Android app with Host Card Emulation). What works today: the tag opens the guest's card page
(and the Add to Google Wallet button) when a phone taps it. A cashier phone could read an NFC tag/card with Web NFC (Android Chrome only), which can be added later.

## Tests on a PC
`g++ -std=c++11 -I firmware/kqcs-display firmware/tests/test_protocol.cpp -o t && ./t`
