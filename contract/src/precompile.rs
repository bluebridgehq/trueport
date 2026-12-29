//! Ethereum's built in helper contracts, mapped to Stellar's own crypto functions where they exist.
//! Not supported: Blake2 (9), blob proofs (10) and BLS (11 and up). Calling those fails.
use crate::machine::Rules;
use crate::world::Address;
use alloc::{vec, vec::Vec};
use soroban_sdk::{Bytes, Env};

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
    (1..=last).contains(&n)
}

/// None when the address is an ordinary one. Some(None) when the helper refuses its input.
pub fn run(e: &Env, rules: Rules, address: &Address, data: &[u8], gas: &mut u64) -> Option<Option<Vec<u8>>> {
    if !is_one(rules, address) {
        return None;
    }
    let words = (data.len() as u64).div_ceil(32);
    let price = match number(address) {
        2 => 60 + 12 * words,
        3 => 600 + 120 * words,
        4 => 15 + 3 * words,
        _ => return Some(None),
    };
    if *gas < price {
        return Some(None);
    }
    *gas -= price;
    Some(match number(address) {
        2 => Some(e.crypto().sha256(&Bytes::from_slice(e, data)).to_array().to_vec()),
        3 => Some(ripemd160(data)),
        4 => Some(data.to_vec()),
        _ => None,
    })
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
