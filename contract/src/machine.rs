//! Carries out whole transactions, calls between contracts, and the creation of new ones.
use crate::gas;
use crate::word::Word;
use crate::world::{Address, Code, World};
use alloc::vec::Vec;
use soroban_sdk::Env;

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

pub struct Machine<'a> {
    pub env: &'a Env,
    pub world: World<'a>,
    pub block: Block,
    /// Who sent the transaction, and what they pay for each unit of gas.
    pub origin: Address,
    pub price: Word,
}

impl<'a> Machine<'a> {
    pub fn new(env: &'a Env, world: World<'a>, block: Block) -> Machine<'a> {
        Machine {
            env,
            world,
            block,
            origin: [0; 20],
            price: Word::ZERO,
        }
    }

    pub fn delegate(&self, code: &Code) -> Option<Address> {
        if self.block.rules >= Rules::Prague {
            code.delegate()
        } else {
            None
        }
    }
}
