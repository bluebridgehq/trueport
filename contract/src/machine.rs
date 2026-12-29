//! Carries out whole transactions, calls between contracts, and the creation of new ones.
use crate::gas;
use crate::instructions::{Run, Stop};
use crate::precompile;
use crate::word::Word;
use crate::world::{keccak, Address, Checkpoint, Code, World};
use alloc::{rc::Rc, vec, vec::Vec};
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

    /// The address of a new contract: the hash of who made it and their transaction count.
    fn create_address(&self, from: &Address, nonce: u64) -> Address {
        let mut b = vec![0xd6, 0x94];
        b.extend_from_slice(from);
        crate::tx::put_number(&mut b, nonce);
        b[0] = 0xc0 + b.len() as u8 - 1;
        Word::from_bytes(&keccak(self.env, &b)).to_address()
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

    /// Creates a contract on behalf of a running one. Returns its address if that worked.
    pub fn create_inner(&mut self, by: &Message, value: Word, init: Vec<u8>, salt: Option<Word>, gas: u64) -> (Option<Address>, Outcome) {
        let me = &self.world.accounts[by.account];
        let (creator, nonce) = (me.address, me.nonce);
        if by.depth >= MAX_DEPTH || me.balance.lt(&value) || nonce == u64::MAX {
            return (None, Outcome::refused(gas));
        }
        let new = match salt {
            None => self.create_address(&creator, nonce),
            Some(salt) => {
                let mut b = vec![0xff];
                b.extend_from_slice(&creator);
                b.extend_from_slice(&salt.to_bytes());
                b.extend_from_slice(&keccak(self.env, &init));
                Word::from_bytes(&keccak(self.env, &b)).to_address()
            }
        };
        self.world.set_nonce(by.account, nonce + 1);
        let o = self.create(by.account, new, value, init, gas, by.depth + 1);
        (if o.ok { Some(new) } else { None }, o)
    }

    fn create(&mut self, from: usize, address: Address, value: Word, init: Vec<u8>, gas: u64, depth: usize) -> Outcome {
        let account = self.world.account(&address);
        self.world.warm_account(account);
        let a = &self.world.accounts[account];
        if a.nonce != 0 || a.code_hash != [0; 32] {
            return Outcome::refused(0);
        }
        let before = self.world.checkpoint();
        self.world.mark_created(account);
        self.world.set_nonce(account, 1);
        self.world.transfer(from, account, value);
        let caller = self.world.accounts[from].address;
        let m = Message {
            account,
            caller,
            value,
            data: Vec::new(),
            gas,
            read_only: false,
            depth,
        };
        let code = Code::new(init);
        let mut run = Run::new(self, &m, &code, gas);
        let mut stop = run.go();
        let (mut gas, mut output) = (run.gas, run.output);
        if stop == Stop::Done {
            let cost = gas::CODE_BYTE * output.len() as u64;
            if output.len() > gas::MAX_CODE || output.first() == Some(&0xef) || gas < cost {
                stop = Stop::Fail;
            } else {
                gas -= cost;
                self.world.set_code(account, core::mem::take(&mut output));
            }
        }
        self.settle(stop, gas, output, before)
    }
}
