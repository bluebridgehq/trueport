//! Accounts, storage and logs while a transaction runs.
//! Every change is written to a journal first, so a failed call can be undone exactly.
use alloc::{vec, vec::Vec};
use soroban_sdk::{contracttype, Bytes, BytesN, Env};

pub type Address = [u8; 20];

#[contracttype]
pub enum Key {
    /// Balance, transaction count and code hash of an Ethereum address.
    Account(BytesN<20>),
    /// Contract code by its hash, so identical contracts are stored once.
    Code(BytesN<32>),
    Slot(BytesN<20>, BytesN<32>),
}

/// Code plus a map of the places a jump may land, worked out once when the code is stored.
#[contracttype]
pub struct StoredCode(pub Bytes, pub Bytes);

pub struct Code {
    pub bytes: Vec<u8>,
    jumps: Vec<u8>,
}

impl Code {
    pub fn new(bytes: Vec<u8>) -> Code {
        let mut jumps = vec![0; bytes.len() / 8 + 1];
        let mut i = 0;
        while i < bytes.len() {
            match bytes[i] {
                0x5b => jumps[i / 8] |= 1 << (i % 8),
                op @ 0x60..=0x7f => i += op as usize - 0x5f,
                _ => {}
            }
            i += 1;
        }
        Code { bytes, jumps }
    }

    #[inline]
    pub fn can_jump_to(&self, at: usize) -> bool {
        at < self.bytes.len() && self.jumps[at / 8] >> (at % 8) & 1 == 1
    }
}

pub fn to_vec(b: &Bytes) -> Vec<u8> {
    let mut v = vec![0; b.len() as usize];
    b.copy_into_slice(&mut v);
    v
}

pub fn keccak(e: &Env, data: &[u8]) -> [u8; 32] {
    e.crypto().keccak256(&Bytes::from_slice(e, data)).to_array()
}

pub fn store_code(e: &Env, code: &Code) -> [u8; 32] {
    let hash = keccak(e, &code.bytes);
    let key = Key::Code(BytesN::from_array(e, &hash));
    if !e.storage().persistent().has(&key) {
        let stored = StoredCode(Bytes::from_slice(e, &code.bytes), Bytes::from_slice(e, &code.jumps));
        e.storage().persistent().set(&key, &stored);
    }
    hash
}
