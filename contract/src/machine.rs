//! Carries out whole transactions, calls between contracts, and the creation of new ones.
use crate::gas;
use crate::instructions::{Run, Stop};
use crate::precompile;
use crate::word::Word;
use crate::world::{Address, Checkpoint, Code, World};
use alloc::{rc::Rc, vec::Vec};
use soroban_sdk::Env;

/// Ethereum allows 1024 nested calls. Stellar's own stack is smaller, so we stop earlier.
const MAX_DEPTH: usize = 64;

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

    /// Runs a call. `payer` is set when the call moves ether.
    pub fn call(&mut self, m: Message, payer: Option<usize>, code_address: &Address, code: Rc<Code>) -> Outcome {
        if m.depth > MAX_DEPTH {
            return Outcome::refused(m.gas);
        }
        let before = self.world.checkpoint();
        if let Some(payer) = payer {
            if !self.world.transfer(payer, m.account, m.value) {
                return Outcome::refused(m.gas);
            }
        }
        let mut gas = m.gas;
        let (stop, output) = match precompile::run(self.env, self.block.rules, code_address, &m.data, &mut gas) {
            Some(Some(output)) => (Stop::Done, output),
            Some(None) => (Stop::Fail, Vec::new()),
            None if code.bytes.is_empty() => (Stop::Done, Vec::new()),
            None => {
                let mut run = Run::new(self, &m, &code, gas);
                let stop = run.go();
                gas = run.gas;
                (stop, run.output)
            }
        };
        self.settle(stop, gas, output, before)
    }

    fn settle(&mut self, stop: Stop, gas: u64, output: Vec<u8>, before: Checkpoint) -> Outcome {
        if stop != Stop::Done {
            self.world.undo_to(before);
        }
        match stop {
            Stop::Fail => Outcome::refused(0),
            _ => Outcome {
                ok: stop == Stop::Done,
                gas,
                output,
            },
        }
    }
}
