//! Carries out whole transactions, calls between contracts, and the creation of new ones.
use crate::gas;
use crate::word::Word;
use crate::world::Address;
use alloc::vec::Vec;

/// Which year's Ethereum rules to follow.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Rules {
    Cancun,
    Prague,
    Osaka,
}

pub struct Block {
    pub rules: Rules,
    pub chain_id: u64,
    pub number: u64,
    pub timestamp: u64,
    pub coinbase: Address,
    pub gas_limit: u64,
    pub base_fee: Word,
    pub blob_base_fee: Word,
    pub random: Word,
}

/// A transaction whose sender has already been proven.
pub struct Transaction {
    pub from: Address,
    pub to: Option<Address>,
    pub nonce: u64,
    pub value: Word,
    pub data: Vec<u8>,
    pub gas_limit: u64,
    pub max_fee: Word,
    pub priority_fee: Word,
    pub access_list: Vec<(Address, Vec<Word>)>,
}

pub struct Receipt {
    pub ok: bool,
    pub gas_used: u64,
    pub output: Vec<u8>,
    pub created: Option<Address>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Invalid {
    Nonce,
    Balance,
    Gas,
    Fee,
    TooBig,
}

pub struct Message {
    /// Account whose storage and balance are used.
    pub account: usize,
    pub caller: Address,
    pub value: Word,
    pub data: Vec<u8>,
    pub gas: u64,
    pub read_only: bool,
    pub depth: usize,
}

pub struct Outcome {
    pub ok: bool,
    /// What was not used.
    pub gas: u64,
    pub output: Vec<u8>,
}

impl Outcome {
    fn refused(gas: u64) -> Outcome {
        Outcome {
            ok: false,
            gas,
            output: Vec::new(),
        }
    }
}
