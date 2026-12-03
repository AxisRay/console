//! The RM-08's `.binX` update files, ported from Ferrite's `tools/binx.py` (and `tools/rm08.py`'s checks): the
//! XOR transform (its own inverse), the checks a file must pass before it goes to the radio, and `pack` for a flat
//! Ferrite image. Radtel's flasher sends a `.binX` as it is on disk; the bootloader decodes it.
//!
//! Layout (FINDINGS ".binX format"):
//! - 0x000-0x7FF plain (the vectors; the model tag `C8000       ` at 0x3E0 and 0x7E0);
//! - from 0x800 a repeating 0xA8-byte stride, its phase from file offset 0x818: +0x00-0x37 XOR "KDHT"[i % 4],
//!   +0x38-0x6F XOR "RBGI"[i % 4], +0x70-0xA7 plain; a byte equal to 0x00, 0xFF, the key byte or its complement is
//!   left as it is;
//! - the last 10 packets (560 bytes) plain (V0.14's; `pack` ends with at least 1 KB of 0xFF, which the XOR never
//!   changes, so the rule doesn't matter for our images).
//!
//! Nothing here talks to a radio.

pub const APP_BASE: u32 = 0x0800_4000;
/// The 1 MB part less the 16 KB bootloader.
pub const APP_MAX: usize = 0x0810_0000 - APP_BASE as usize;
pub const MODEL_TAG: &[u8; 12] = b"C8000       ";
pub const TAG_OFFSETS: [usize; 2] = [0x3E0, 0x7E0];
/// The bootloader's data bytes per packet.
pub const PACKET: usize = 56;
pub const PAD_MIN: usize = 1024;
pub const PLAIN_TAIL: usize = 10 * PACKET;
const ENC_START: usize = 0x800;
const PHASE: usize = 0x818;
const STRIDE: usize = 0xA8;
const SEG: usize = 0x38;
const KEYS: [Option<&[u8; 4]>; 3] = [Some(b"KDHT"), Some(b"RBGI"), None];

/// The transform with an explicit plain tail (binx.py's `crypt(buf, plain_tail=...)`).
pub fn crypt_tail(buf: &[u8], plain_tail: usize) -> Vec<u8> {
    let mut out = buf.to_vec();
    let end = out.len().saturating_sub(plain_tail).max(ENC_START);
    for i in ENC_START..end.min(out.len()) {
        let Some(key) = KEYS[((i - PHASE % STRIDE + STRIDE) % STRIDE) / SEG] else { continue };
        let (k, p) = (key[i % 4], out[i]);
        if p != 0x00 && p != 0xFF && p != k && p != k ^ 0xFF {
            out[i] = p ^ k;
        }
    }
    out
}

/// Encodes or decodes (the same operation) a whole file.
pub fn crypt(buf: &[u8]) -> Vec<u8> {
    crypt_tail(buf, PLAIN_TAIL)
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// Why `data` (a `.binX` or its decoded image: the first 2 KB are plain in both) can't go to an RM-08; empty when
/// it can (`tools/rm08.py` `image_problems`, what `flash` refuses).
pub fn problems(data: &[u8]) -> Vec<String> {
    let mut bad = Vec::new();
    if data.len() <= ENC_START {
        return vec![format!("{} bytes: too short for an image", data.len())];
    }
    if data.len() > APP_MAX {
        bad.push(format!("{} bytes: more than the app area ({APP_MAX})", data.len()));
    }
    for off in TAG_OFFSETS {
        if &data[off..off + 12] != MODEL_TAG {
            bad.push(format!(
                "the model tag at {off:#05x} is {:?}, not \"C8000       \": not an RM-08 image",
                String::from_utf8_lossy(&data[off..off + 12])
            ));
        }
    }
    let (sp, reset) = (u32le(data, 0), u32le(data, 4));
    if !(0x2000_0000 < sp && sp <= 0x2003_8000) {
        bad.push(format!("initial stack {sp:#010x} not in SRAM"));
    }
    if !(reset & 1 == 1 && APP_BASE <= reset && (reset as u64) < APP_BASE as u64 + data.len() as u64) {
        bad.push(format!("reset vector {reset:#010x} not Thumb code inside the image at {APP_BASE:#010x}"));
    }
    bad
}

/// binx.py's `check_image`, for a flat image `pack` takes (stricter: the stack in the 96 KB of RAM, the reset
/// vector past the vector table).
pub fn check_flat(raw: &[u8]) -> Vec<String> {
    if raw.len() < ENC_START + 16 {
        return vec![format!("too short: {} bytes", raw.len())];
    }
    let mut bad = Vec::new();
    for off in TAG_OFFSETS {
        if &raw[off..off + 12] != MODEL_TAG {
            bad.push(format!("the model tag at {off:#x} is not \"C8000       \""));
        }
    }
    let (sp, reset) = (u32le(raw, 0), u32le(raw, 4));
    if !(0x2000_0000 < sp && sp <= 0x2001_8000) {
        bad.push(format!("initial stack {sp:#010x} is not in RAM"));
    }
    if !(reset & 1 == 1 && APP_BASE + 0x100 <= reset && (reset as u64) < APP_BASE as u64 + raw.len() as u64) {
        bad.push(format!("reset vector {reset:#010x} is not Thumb code inside the image"));
    }
    if APP_BASE as usize + raw.len() > 0x0810_0000 {
        bad.push("runs past the end of the MCU's flash".into());
    }
    bad
}

/// At least 1 KB of 0xFF, then up to a whole 56-byte packet.
pub fn pad(raw: &[u8]) -> Vec<u8> {
    let mut n = raw.len() + PAD_MIN;
    n += (PACKET - n % PACKET) % PACKET;
    let mut v = raw.to_vec();
    v.resize(n, 0xFF);
    v
}

/// A flat Ferrite image (load 0x08004000) as a `.binX`: checked, padded, encoded, round-tripped.
pub fn pack(raw: &[u8]) -> Result<Vec<u8>, Vec<String>> {
    let bad = check_flat(raw);
    if !bad.is_empty() {
        return Err(bad);
    }
    let padded = pad(raw);
    let enc = crypt(&padded);
    if crypt(&enc) != padded || enc[..ENC_START] != padded[..ENC_START] {
        return Err(vec!["the round trip failed".into()]);
    }
    Ok(enc)
}

/// The decoded image of a `.binX` (checked first).
pub fn decode(binx: &[u8]) -> Result<Vec<u8>, Vec<String>> {
    let bad = problems(binx);
    if !bad.is_empty() {
        return Err(bad);
    }
    Ok(crypt(binx))
}

/// The bootloader's packets: 56 bytes each, the last zero-padded (Radtel's flasher).
pub fn packets(data: &[u8]) -> Vec<[u8; PACKET]> {
    data.chunks(PACKET)
        .map(|c| {
            let mut p = [0u8; PACKET];
            p[..c.len()].copy_from_slice(c);
            p
        })
        .collect()
}

#[cfg(test)]
pub(crate) fn test_image(n: usize) -> Vec<u8> {
    // binx.py's tests use random bytes; a fixed pattern here, the same in tests/unit/rm08usb.test.ts
    let mut raw: Vec<u8> = (0..n).map(|i| ((i * 13 + 5) & 0xFF) as u8).collect();
    raw[0..4].copy_from_slice(&0x2001_8000u32.to_le_bytes());
    raw[4..8].copy_from_slice(&(APP_BASE + 0x801).to_le_bytes());
    for off in TAG_OFFSETS {
        raw[off..off + 12].copy_from_slice(MODEL_TAG);
    }
    raw
}

#[cfg(test)]
mod tests {
    use super::*;
    use ferrite_core::sha256::sha256;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn its_own_inverse() {
        for n in [0usize, 0x7FF, 0x800, 0x900, 5000, 123_457] {
            let x: Vec<u8> = (0..n).map(|i| (i.wrapping_mul(2654435761) >> 7) as u8).collect();
            assert_eq!(crypt(&crypt(&x)), x, "{n}");
        }
    }

    #[test]
    fn header_and_skip_rule() {
        let x: Vec<u8> = (0..256 * 40).map(|i| i as u8).collect();
        let y = crypt(&x);
        assert_eq!(y[..0x800], x[..0x800]);
        for i in 0x800..x.len() - PLAIN_TAIL {
            if x[i] == 0 || x[i] == 0xFF {
                assert_eq!(y[i], x[i]);
            }
        }
        assert_eq!(y[x.len() - PLAIN_TAIL..], x[x.len() - PLAIN_TAIL..]);
    }

    /// The keys' placement, packet by packet (binx.py's docstring): from packet 37 on, p % 3 == 1 "KDHT",
    /// p % 3 == 2 "RBGI", p % 3 == 0 plain.
    #[test]
    fn key_by_packet() {
        let x = vec![0x5Au8; 60 * PACKET];
        let y = crypt_tail(&x, 0);
        for p in 37..60 {
            let i = p * PACKET;
            let want = match p % 3 {
                1 => 0x5A ^ b"KDHT"[i % 4],
                2 => 0x5A ^ b"RBGI"[i % 4],
                _ => 0x5A,
            };
            assert_eq!(y[i], want, "packet {p}");
        }
    }

    /// A vector shared with the TypeScript side (tests/unit/rm08usb.test.ts) and with binx.py: the SHA-256 of
    /// `pack(test_image(20000))`, checked with `python3 -c 'import binx; ...'` when it was written.
    #[test]
    fn pack_vector() {
        let raw = test_image(20000);
        let enc = pack(&raw).unwrap();
        assert_eq!(enc.len(), 21056);
        assert_eq!(enc.len() % PACKET, 0);
        assert_eq!(enc[..0x800], raw[..0x800]);
        assert_eq!(crypt(&enc)[..raw.len()], raw[..]);
        assert!(crypt(&enc)[raw.len()..].iter().all(|&b| b == 0xFF));
        assert_eq!(crypt_tail(&enc, 0), crypt(&enc));
        assert_eq!(hex(&sha256(&enc)), PACK_VECTOR_SHA256);
        assert!(problems(&enc).is_empty());
        assert_eq!(decode(&enc).unwrap(), pad(&raw));
    }

    /// binx.py's `crypt` of 5,000 bytes `(i * 2654435761 >> 7) & 0xFF`, unpadded and untagged.
    #[test]
    fn crypt_vector() {
        let x: Vec<u8> = (0..5000u64).map(|i| ((i * 2654435761) >> 7) as u8).collect();
        assert_eq!(hex(&sha256(&crypt(&x))), "bdddc4adf0f9ddbc408d5210482ff925a7b03118e66a07a1d065ba82d192711c");
    }

    pub(crate) const PACK_VECTOR_SHA256: &str = "dad4bd23047b123ce6c1c51e57b4afe6eb638401b23fc6a61180a88294c016d3";

    #[test]
    fn refusals() {
        let mut raw = test_image(20000);
        raw[0x7E0..0x7E5].copy_from_slice(b"RT-95");
        assert!(pack(&raw).is_err());
        assert!(!problems(&raw).is_empty());
        let mut raw = test_image(20000);
        raw[4..8].copy_from_slice(&0x0800_0101u32.to_le_bytes());
        assert!(pack(&raw).is_err());
        assert!(!problems(&raw).is_empty());
        assert!(!problems(&test_image(20000)[..300]).is_empty());
        let mut big = test_image(20000);
        big.resize(APP_MAX + 1, 0xFF);
        assert!(!problems(&big).is_empty());
        let mut rt = test_image(20000);
        rt[0x3E0..0x3EC].copy_from_slice(b"RT-950      ");
        assert!(problems(&rt).iter().any(|p| p.contains("0x3e0")));
        assert!(decode(&rt).is_err());
    }

    #[test]
    fn packets_pad_the_last() {
        assert_eq!(packets(&[0u8; 435_064]).len(), 7769);
        let p = packets(&[1u8; 60]);
        assert_eq!(p.len(), 2);
        assert_eq!(p[1][..4], [1, 1, 1, 1]);
        assert!(p[1][4..].iter().all(|&b| b == 0));
    }

    /// The stock V0.14 file decodes to the known image, where those files are (never in the repository).
    #[test]
    fn stock_v014_when_present() {
        // the stock file lives in a zip there; `RM08_BINX` names it unpacked (binx.py's check-stock does the same)
        let (Ok(enc), Ok(home)) = (std::env::var("RM08_BINX"), std::env::var("HOME")) else { return };
        let dec = std::path::Path::new(&home).join("Code/rm08/RM08_V0.14_decoded.bin");
        if let (Ok(d), Ok(e)) = (std::fs::read(dec), std::fs::read(enc)) {
            assert_eq!(crypt(&e), d);
            assert_eq!(crypt(&d), e);
            assert!(problems(&e).is_empty());
        }
    }
}
