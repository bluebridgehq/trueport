//! Ethereum's built in helper contracts, mapped to Stellar's own crypto functions where they exist.
//! Not supported: Blake2 (9), blob proofs (10) and BLS (11 and up). Calling those fails.
use crate::machine::Rules;
use crate::word::Word;
use crate::world::{keccak, Address};
use alloc::{vec, vec::Vec};
use soroban_sdk::crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine};
use soroban_sdk::{Bytes, BytesN, Env, U256};

const SECP_N: Word = Word([0xbfd25e8cd0364141, 0xbaaedce6af48a03b, 0xfffffffffffffffe, u64::MAX]);
const SECP_P: Word = Word([0xfffffffefffffc2f, u64::MAX, u64::MAX, u64::MAX]);
const P256_N: Word = Word([0xf3b9cac2fc632551, 0xbce6faada7179e84, u64::MAX, 0xffffffff00000000]);
const BN_P: Word = Word([0x3c208c16d87cfd47, 0x97816a916871ca8d, 0xb85045b68181585d, 0x30644e72e131a029]);

fn number(address: &Address) -> u64 {
    if address[..18] == [0; 18] {
        (address[18] as u64) << 8 | address[19] as u64
    } else {
        0
    }
}

pub fn is_one(rules: Rules, address: &Address) -> bool {
    let last = if rules >= Rules::Prague { 0x11 } else { 0x0a };
    let n = number(address);
    (1..=last).contains(&n) || (n == 0x100 && rules >= Rules::Osaka)
}

/// None when the address is an ordinary one. Some(None) when the helper refuses its input.
pub fn run(e: &Env, rules: Rules, address: &Address, data: &[u8], gas: &mut u64) -> Option<Option<Vec<u8>>> {
    if !is_one(rules, address) {
        return None;
    }
    let words = (data.len() as u64).div_ceil(32);
    let price = match number(address) {
        1 => 3000,
        2 => 60 + 12 * words,
        3 => 600 + 120 * words,
        4 => 15 + 3 * words,
        5 => power_price(rules, data)?,
        6 => 150,
        7 => 6000,
        8 => 45000 + 34000 * (data.len() as u64 / 192),
        0x100 => 6900,
        _ => return Some(None),
    };
    if *gas < price {
        return Some(None);
    }
    *gas -= price;
    Some(match number(address) {
        1 => Some(recover(e, data)),
        2 => Some(e.crypto().sha256(&Bytes::from_slice(e, data)).to_array().to_vec()),
        3 => Some(ripemd160(data)),
        4 => Some(data.to_vec()),
        5 => power(data),
        6 => curve_add(e, data),
        7 => curve_mul(e, data),
        8 => pairing(e, data),
        _ => Some(passkey(e, data)),
    })
}

/// 32 bytes of input, with zeros past the end.
fn part(data: &[u8], at: usize) -> [u8; 32] {
    let mut b = [0; 32];
    if at < data.len() {
        let n = (data.len() - at).min(32);
        b[..n].copy_from_slice(&data[at..at + n]);
    }
    b
}

fn word(data: &[u8], at: usize) -> Word {
    Word::from_bytes(&part(data, at))
}

/// Finds who signed a message. Stellar stops the whole transaction on a bad signature while
/// Ethereum answers with nothing, so bad ones have to be spotted first.
fn recover(e: &Env, data: &[u8]) -> Vec<u8> {
    let (v, r, s) = (word(data, 32), word(data, 64), word(data, 96));
    let mut parity = match v.small() {
        Some(27) => 0,
        Some(28) => 1,
        _ => return Vec::new(),
    };
    let bad = |x: &Word| x.is_zero() || !x.lt(&SECP_N);
    if bad(&r) || bad(&s) || !is_curve_x(r) {
        return Vec::new();
    }
    let other = SECP_N.sub(s);
    let mut low = s;
    if other.lt(&s) {
        low = other;
        parity ^= 1;
    }
    let mut signature = [0; 64];
    signature[..32].copy_from_slice(&r.to_bytes());
    signature[32..].copy_from_slice(&low.to_bytes());
    let digest = BytesN::from_array(e, &part(data, 0));
    let key = e
        .crypto_hazmat()
        .secp256k1_recover(&digest, &BytesN::from_array(e, &signature), parity);
    let mut out = keccak(e, &key.to_array()[1..]);
    out[..12].fill(0);
    out.to_vec()
}

/// Whether some point on the curve has this x, meaning x^3 + 7 has a square root.
fn is_curve_x(x: Word) -> bool {
    x.mul_mod(x, SECP_P)
        .mul_mod(x, SECP_P)
        .add_mod(Word::new(7), SECP_P)
        .is_square(SECP_P)
}

/// Checks the kind of signature phones and passkeys make. Stellar has no way to ask without
/// stopping on a bad signature, so a bad one cancels the whole transaction.
fn passkey(e: &Env, data: &[u8]) -> Vec<u8> {
    let (r, s) = (word(data, 32), word(data, 64));
    let bad = |x: &Word| x.is_zero() || !x.lt(&P256_N);
    if data.len() != 160 || bad(&r) || bad(&s) {
        return Vec::new();
    }
    let other = P256_N.sub(s);
    let low = if other.lt(&s) { other } else { s };
    let mut signature = [0; 64];
    signature[..32].copy_from_slice(&r.to_bytes());
    signature[32..].copy_from_slice(&low.to_bytes());
    let mut key = [4; 65];
    key[1..].copy_from_slice(&data[96..160]);
    let digest = BytesN::from_array(e, &part(data, 0));
    e.crypto_hazmat()
        .secp256r1_verify(&BytesN::from_array(e, &key), &digest, &BytesN::from_array(e, &signature));
    Word::ONE.to_bytes().to_vec()
}

fn mod_power(base: Word, exponent: Word, modulus: Word) -> Word {
    let mut r = Word::ONE.div_rem(modulus).1;
    let base = base.div_rem(modulus).1;
    for i in (0..exponent.bits()).rev() {
        r = r.mul_mod(r, modulus);
        if exponent.0[i as usize / 64] >> (i % 64) & 1 == 1 {
            r = r.mul_mod(base, modulus);
        }
    }
    r
}

fn sizes(data: &[u8]) -> Option<(usize, usize, usize)> {
    let size = |at| word(data, at).small().filter(|n| *n <= 1024).map(|n| n as usize);
    Some((size(0)?, size(32)?, size(64)?))
}

/// Up to 32 bytes read as one number.
fn short(data: &[u8], at: usize, len: usize) -> Word {
    word(data, at).shr(256 - 8 * len as u32)
}

fn power_price(rules: Rules, data: &[u8]) -> Option<u64> {
    let Some((base, exponent, modulus)) = sizes(data) else {
        return Some(u64::MAX);
    };
    let size = base.max(modulus) as u64;
    let head = short(data, 96 + base, exponent.min(32)).bits().saturating_sub(1) as u64;
    let extra = exponent.saturating_sub(32) as u64;
    Some(if rules >= Rules::Osaka {
        let square = size.div_ceil(8).pow(2);
        let work = if size > 32 { 2 * square } else { 16 };
        (work * (16 * extra + head).max(1)).max(500)
    } else {
        (size.div_ceil(8).pow(2) * (8 * extra + head).max(1) / 3).max(200)
    })
}

/// Power with a modulus, for numbers up to 256 bits.
fn power(data: &[u8]) -> Option<Vec<u8>> {
    let (base, exponent, modulus) = sizes(data)?;
    if base.max(exponent).max(modulus) > 32 {
        return None;
    }
    let m = short(data, 96 + base + exponent, modulus);
    let r = if m.is_zero() {
        Word::ZERO
    } else {
        mod_power(short(data, 96, base), short(data, 96 + base, exponent), m)
    };
    Some(r.to_bytes()[32 - modulus..].to_vec())
}

fn point(e: &Env, data: &[u8], at: usize) -> Option<Bn254G1Affine> {
    let (x, y) = (word(data, at), word(data, at + 32));
    if !x.lt(&BN_P) || !y.lt(&BN_P) {
        return None;
    }
    if !(x.is_zero() && y.is_zero()) {
        let right = x.mul_mod(x, BN_P).mul_mod(x, BN_P).add_mod(Word::new(3), BN_P);
        if y.mul_mod(y, BN_P) != right {
            return None;
        }
    }
    let mut b = [0; 64];
    b[..32].copy_from_slice(&x.to_bytes());
    b[32..].copy_from_slice(&y.to_bytes());
    Some(Bn254G1Affine::from_bytes(BytesN::from_array(e, &b)))
}

fn curve_add(e: &Env, data: &[u8]) -> Option<Vec<u8>> {
    let (a, b) = (point(e, data, 0)?, point(e, data, 64)?);
    Some(e.crypto().bn254().g1_add(&a, &b).to_bytes().to_array().to_vec())
}

fn curve_mul(e: &Env, data: &[u8]) -> Option<Vec<u8>> {
    let a = point(e, data, 0)?;
    let by = Bn254Fr::from_u256(U256::from_be_bytes(e, &Bytes::from_slice(e, &part(data, 64))));
    Some(e.crypto().bn254().g1_mul(&a, &by).to_bytes().to_array().to_vec())
}

fn pairing(e: &Env, data: &[u8]) -> Option<Vec<u8>> {
    if !data.len().is_multiple_of(192) {
        return None;
    }
    let mut first = soroban_sdk::Vec::new(e);
    let mut second = soroban_sdk::Vec::new(e);
    for at in (0..data.len()).step_by(192) {
        first.push_back(point(e, data, at)?);
        for i in 0..4 {
            if !word(data, at + 64 + 32 * i).lt(&BN_P) {
                return None;
            }
        }
        let b: [u8; 128] = data[at + 64..at + 192].try_into().ok()?;
        second.push_back(Bn254G2Affine::from_bytes(BytesN::from_array(e, &b)));
    }
    let ok = data.is_empty() || e.crypto().bn254().pairing_check(first, second);
    Some(Word::new(ok as u64).to_bytes().to_vec())
}

fn ripemd160(data: &[u8]) -> Vec<u8> {
    const R: [&[u8; 16]; 10] = [
        &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        &[7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8],
        &[3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12],
        &[1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2],
        &[4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13],
        &[5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12],
        &[6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2],
        &[15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13],
        &[8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14],
        &[12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11],
    ];
    const S: [&[u8; 16]; 10] = [
        &[11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8],
        &[7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12],
        &[11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5],
        &[11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12],
        &[9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6],
        &[8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6],
        &[9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11],
        &[9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5],
        &[15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8],
        &[8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11],
    ];
    const K: [u32; 10] = [
        0, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e, 0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0,
    ];
    let mix = |round: usize, x: u32, y: u32, z: u32| match round {
        0 => x ^ y ^ z,
        1 => (x & y) | (!x & z),
        2 => (x | !y) ^ z,
        3 => (x & z) | (y & !z),
        _ => x ^ (y | !z),
    };
    let mut h: [u32; 5] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    let mut m = data.to_vec();
    m.push(0x80);
    m.resize((m.len() + 8).div_ceil(64) * 64 - 8, 0);
    m.extend_from_slice(&(data.len() as u64 * 8).to_le_bytes());
    for chunk in m.chunks(64) {
        let x = |i: u8| u32::from_le_bytes(chunk[4 * i as usize..4 * i as usize + 4].try_into().unwrap());
        let mut lines = [h; 2];
        for (side, v) in lines.iter_mut().enumerate() {
            for round in 0..5 {
                let row = 5 * side + round;
                let pick = if side == 0 { round } else { 4 - round };
                for i in 0..16 {
                    let t = v[0]
                        .wrapping_add(mix(pick, v[1], v[2], v[3]))
                        .wrapping_add(x(R[row][i]))
                        .wrapping_add(K[row]);
                    let t = t.rotate_left(S[row][i] as u32).wrapping_add(v[4]);
                    *v = [v[4], t, v[1], v[2].rotate_left(10), v[3]];
                }
            }
        }
        let [a, b] = lines;
        h = [
            h[1].wrapping_add(a[2]).wrapping_add(b[3]),
            h[2].wrapping_add(a[3]).wrapping_add(b[4]),
            h[3].wrapping_add(a[4]).wrapping_add(b[0]),
            h[4].wrapping_add(a[0]).wrapping_add(b[1]),
            h[0].wrapping_add(a[1]).wrapping_add(b[2]),
        ];
    }
    let mut out = vec![0; 12];
    for x in h {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}
