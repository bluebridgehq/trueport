//! Ethereum's price list. Counting gas exactly matters because contracts can see it,
//! and because it lets a replay be checked against the gas Ethereum recorded.

pub const COLD_ACCOUNT: u64 = 2600;
pub const COLD_SLOT: u64 = 2100;
pub const WARM: u64 = 100;
pub const NEW_ACCOUNT: u64 = 25000;
pub const CALL_VALUE: u64 = 9000;
pub const CALL_STIPEND: u64 = 2300;
pub const CREATE: u64 = 32000;
pub const CODE_BYTE: u64 = 200;
pub const MAX_CODE: usize = 24576;
pub const MAX_INIT_CODE: usize = 2 * MAX_CODE;

pub fn words(bytes: usize) -> u64 {
    (bytes as u64).div_ceil(32)
}

/// What a memory of this many words has cost in total.
pub fn memory(words: u64) -> u64 {
    3 * words + words * words / 512
}
