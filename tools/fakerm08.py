#!/usr/bin/env python3
"""A fake Radtel RM-08 on USB, for tools/bridge.py --fake-rm08: the radio's side of Radtel's 64-byte HID reports
(report ID 0xF0, len, cmd, arg big-endian, data, CRC-16/XMODEM big-endian; Ferrite's drivers/at32-usbd), so Console
can drive "an RM-08 over USB" with no hardware.

Its modes (the radio's firmware at the moment):
- "ferrite": Ferrite's image. HANDSHAKE (0x01) "PROGRAMC8000U" -> ACK + "FERRITE"; CONSOLE ('c') reports carry the
  link's bytes, which go to the simulator's TCP cable (ferrite-sim --term-tcp PORT; built with --features
  radio-rm08 for the RM-08's own UI, any build for the link); the simulator's bytes come back in 'c' reports of at
  most 57, `arg` counting them. 'U' -> ACK, then the bootloader (as Ferrite does, CONSOLE-RM08.md 3); anything else
  0xE3; a bad report 0xE4.
- "stock": V0.14's app: the handshake (ACK, no data) into CPS mode, 0x02 version, 'F' session, 'R' 32 bytes of a
  made-up settings flash (the nine RAM windows answered from "RAM"), 'E', 'U' -> the bootloader. Nothing else.
- "bootloader": Radtel's, as its flasher knows it: silent to "PROGRAMC8000U"; 0x01 "BOOTLOADER", 0x04 count, 0x03
  packets of 56, 0x45 finish -> back to "ferrite" (a new image), the restart dropping the device.

The fake keeps no state between runs; it never touches a real device. Python 3 standard library only.

    python3 tools/fakerm08.py --self-test
"""
import sys

REPORT_LEN, REPORT_ID, MAX_DATA = 64, 0xF0, 57
ACK, E_HANDSHAKE, E_DATA, E_ADDRESS, E_WRITE = 0x06, 0xE1, 0xE2, 0xE3, 0xE4
HANDSHAKE, CPS_VERSION, CPS_SESSION, CPS_READ, CPS_END, CPS_TO_BOOT = 0x01, 0x02, ord("F"), ord("R"), ord("E"), ord("U")
BL_DATA, BL_COUNT, BL_FINISH = 0x03, 0x04, 0x45
CONSOLE = ord("c")
APP_HELLO, BOOT_HELLO, FERRITE_HELLO = b"PROGRAMC8000U", b"BOOTLOADER", b"FERRITE"
RAM_WINDOWS = (0x8000, 0x8020, 0x9000, 0x9020, 0x9040, 0xB000, 0xB020, 0xB040, 0xB060)
PACKET = 56


def crc16(data):
    crc = 0
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def encode(cmd, arg=0, data=b"", pad=0x00):
    data = bytes(data)[:MAX_DATA]
    body = bytes([cmd]) + (arg & 0xFFFF).to_bytes(2, "big") + data
    r = bytes([REPORT_ID, len(body) + 2]) + body + crc16(body).to_bytes(2, "big")
    return r + bytes([pad]) * (REPORT_LEN - len(r))


def decode(r):
    """(cmd, arg, data), or None for a report that fails its checks."""
    r = bytes(r)
    if len(r) == REPORT_LEN - 1 and r[:1] != bytes([REPORT_ID]):
        r = bytes([REPORT_ID]) + r
    if len(r) < 7 or r[0] != REPORT_ID:
        return None
    n = r[1]
    if n < 5 or n + 2 > len(r) or n + 2 > REPORT_LEN or crc16(r[2:n]) != int.from_bytes(r[n:n + 2], "big"):
        return None
    return r[2], int.from_bytes(r[3:5], "big"), r[5:n]


class FakeRM08:
    """The radio's side. `to_host(report)` sends a report to Console; `to_link(bytes)` gives the console's bytes to
    the simulator; `restart()` is called when the radio restarts (the bridge drops the client, as USB would)."""

    def __init__(self, to_host, to_link, log=lambda *a: None, mode="ferrite"):
        self.to_host, self.to_link, self.log = to_host, to_link, log
        self.mode = mode
        self.restart = lambda: None
        self.state = 0           # stock: 0 normal, 1-3 CPS
        self.seq_in = self.seq_out = 0
        self.gaps = 0
        self.count = None
        self.flashed = {}
        self.finished = False
        self.spi = bytes((i * 7 + (i >> 8)) & 0xFF for i in range(0x10000))

    def reply(self, cmd, status, data=b""):
        self.to_host(encode(cmd, status, data))

    def from_link(self, b):
        """The simulator's bytes, to Console in 'c' reports (Ferrite's image only)."""
        if self.mode != "ferrite":
            return
        for i in range(0, len(b), MAX_DATA):
            self.to_host(encode(CONSOLE, self.seq_out, b[i:i + MAX_DATA]))
            self.seq_out = (self.seq_out + 1) & 0xFFFF

    def from_host(self, r):
        f = decode(r)
        if f is None:
            self.log("fake RM-08: a bad report")
            self.reply(HANDSHAKE if self.mode != "bootloader" else 0, E_WRITE if self.mode != "bootloader" else E_DATA)
            return
        getattr(self, "_" + self.mode)(*f)

    def _go(self, mode):
        self.log(f"fake RM-08: restarts as {mode}")
        self.mode, self.state, self.seq_in, self.seq_out = mode, 0, 0, 0
        self.restart()

    def _ferrite(self, cmd, arg, data):
        if cmd == HANDSHAKE and data == APP_HELLO:
            self.seq_in = self.seq_out = 0
            self.reply(HANDSHAKE, ACK, FERRITE_HELLO)
        elif cmd == CONSOLE:
            if arg != self.seq_in:
                self.gaps += 1
                self.log(f"fake RM-08: report {arg} from the host, {self.seq_in} expected")
            self.seq_in = (arg + 1) & 0xFFFF
            if data:
                self.to_link(data)
        elif cmd == CPS_TO_BOOT:
            self.reply(cmd, ACK)
            self._go("bootloader")
        else:
            self.reply(cmd, E_ADDRESS)

    def _stock(self, cmd, arg, data):
        if self.state == 0:
            if data == APP_HELLO:
                self.state = 1
                self.reply(HANDSHAKE, ACK)
            else:
                self.reply(HANDSHAKE, E_WRITE)
        elif self.state == 1:
            if cmd == CPS_VERSION:
                self.state = 2
                self.reply(cmd, ACK, b"Ver0.14SVer1.00")
            else:
                self.reply(cmd, E_ADDRESS)
        elif self.state == 2:
            if cmd == CPS_SESSION:
                self.state = 3
                self.reply(cmd, ACK, bytes(range(32)))
            elif cmd == CPS_TO_BOOT:
                self.reply(cmd, ACK)
                self._go("bootloader")
            else:
                self.reply(cmd, E_ADDRESS)
        elif cmd == CPS_READ:
            if arg in RAM_WINDOWS:
                self.reply(cmd, ACK, bytes([0xA0 | RAM_WINDOWS.index(arg)]) * 32)
            else:
                self.reply(cmd, ACK, self.spi[arg:arg + 32])
        elif cmd == CPS_END:
            self.reply(cmd, ACK)
            self.state = 0
        # anything else in state 3: stock doesn't answer

    def _bootloader(self, cmd, arg, data):
        if cmd == HANDSHAKE and data == APP_HELLO:
            return  # the bootloader doesn't answer the app's handshake
        if cmd == HANDSHAKE:
            self.reply(cmd, ACK if data == BOOT_HELLO else E_HANDSHAKE)
        elif cmd == BL_COUNT:
            self.count = int.from_bytes(data[:2], "big")
            self.flashed = {}
            self.reply(cmd, ACK)
        elif cmd == BL_DATA:
            if self.count is None or arg >= self.count or len(data) != PACKET:
                self.reply(cmd, E_ADDRESS)
                return
            self.flashed[arg] = data
            self.reply(cmd, ACK)
        elif cmd == BL_FINISH:
            ok = self.count is not None and len(self.flashed) == self.count
            self.reply(cmd, ACK if ok else E_WRITE)
            if ok:
                self.finished = True
                self._go("ferrite")
        else:
            self.reply(cmd, E_HANDSHAKE)


def self_test():
    out, link = [], []
    f = FakeRM08(out.append, link.extend)
    # the shared vector (Ferrite's frame.rs): 'R' at 0x1240
    assert encode(CPS_READ, 0x1240, pad=0xFF)[:7] == bytes([0xF0, 0x05, 0x52, 0x12, 0x40, 0x1D, 0x7B])
    assert crc16(b"123456789") == 0x31C3
    f.from_host(encode(HANDSHAKE, 0, APP_HELLO, 0xFF))
    assert decode(out.pop()) == (HANDSHAKE, ACK, FERRITE_HELLO)
    f.from_host(encode(CONSOLE, 0, b"\x00abc", 0xFF))
    assert bytes(link) == b"\x00abc"
    f.from_link(bytes(range(100)))
    assert [decode(r)[1] for r in out] == [0, 1] and b"".join(decode(r)[2] for r in out) == bytes(range(100))
    out.clear()
    f.from_host(encode(CPS_TO_BOOT, 0, b"", 0xFF))
    assert decode(out.pop())[1] == ACK and f.mode == "bootloader"
    f.from_host(encode(HANDSHAKE, 0, APP_HELLO, 0xFF))
    assert not out
    s = FakeRM08(out.append, link.extend, mode="stock")
    for cmd, data in ((HANDSHAKE, APP_HELLO), (CPS_VERSION, b""), (CPS_SESSION, b"")):
        s.from_host(encode(cmd, 0, data, 0xFF))
        assert decode(out.pop())[1] == ACK
    s.from_host(encode(CPS_READ, 0x0040, b"", 0xFF))
    assert decode(out.pop())[2] == s.spi[0x40:0x60]
    print("fakerm08: ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    else:
        sys.exit(__doc__)
