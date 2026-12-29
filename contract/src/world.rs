//! Accounts, storage and logs while a transaction runs.
//! Every change is written to a journal first, so a failed call can be undone exactly.
use crate::stellar::Payout;
use crate::word::Word;
use alloc::{rc::Rc, vec, vec::Vec};
use soroban_sdk::{contracttype, symbol_short, Address as StellarAddress, Bytes, BytesN, Env};

pub type Address = [u8; 20];

#[contracttype]
pub enum Key {
    /// Balance, transaction count and code hash of an Ethereum address.
    Account(BytesN<20>),
    /// Contract code by its hash, so identical contracts are stored once.
    Code(BytesN<32>),
    Slot(BytesN<20>, BytesN<32>),
    /// The Stellar contract for XLM.
    Xlm,
}

#[contracttype]
pub struct StoredAccount(pub BytesN<32>, pub u64, pub BytesN<32>);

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

    /// EIP-7702: an ordinary account may point at a contract whose code it uses.
    pub fn delegate(&self) -> Option<Address> {
        if self.bytes.len() == 23 && self.bytes.starts_with(&[0xef, 0x01, 0x00]) {
            self.bytes[3..].try_into().ok()
        } else {
            None
        }
    }
}

pub struct Account {
    pub address: Address,
    pub balance: Word,
    pub nonce: u64,
    /// All zero when there is no code.
    pub code_hash: [u8; 32],
    code: Option<Rc<Code>>,
    pub warm: bool,
    pub created: bool,
    pub destroyed: bool,
    changed: bool,
}

pub struct Slot {
    pub account: usize,
    pub key: Word,
    /// Value before this transaction.
    pub original: Word,
    pub value: Word,
    pub warm: bool,
}

struct Transient {
    account: usize,
    key: Word,
    value: Word,
}

pub struct Log {
    pub address: Address,
    pub topics: Vec<Word>,
    pub data: Vec<u8>,
}

enum Undo {
    Balance(usize, Word),
    Nonce(usize, u64),
    Code(usize),
    Slot(usize, Word),
    Transient(usize, Word),
    ColdAccount(usize),
    ColdSlot(usize),
    Created(usize),
    Destroyed(usize),
}

pub struct Checkpoint {
    journal: usize,
    logs: usize,
    payouts: usize,
    refund: i64,
}

pub struct World<'a> {
    env: &'a Env,
    /// False when the caller supplied the whole starting state, as a replay does.
    live: bool,
    pub accounts: Vec<Account>,
    pub slots: Vec<Slot>,
    index: Vec<u16>,
    transient: Vec<Transient>,
    pub logs: Vec<Log>,
    pub payouts: Vec<Payout>,
    journal: Vec<Undo>,
    pub refund: i64,
    /// State a replay needed but was not given.
    pub missing: Vec<(Address, Option<Word>)>,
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

impl<'a> World<'a> {
    pub fn new(env: &'a Env, live: bool) -> World<'a> {
        World {
            env,
            live,
            accounts: Vec::with_capacity(16),
            slots: Vec::with_capacity(64),
            index: vec![0; 256],
            transient: Vec::new(),
            logs: Vec::new(),
            payouts: Vec::new(),
            journal: Vec::with_capacity(64),
            refund: 0,
            missing: Vec::new(),
        }
    }

    pub fn add_account(&mut self, address: Address, balance: Word, nonce: u64, code_hash: [u8; 32], code: Option<Code>) -> usize {
        self.accounts.push(Account {
            address,
            balance,
            nonce,
            code_hash,
            code: code.map(Rc::new),
            warm: false,
            created: false,
            destroyed: false,
            changed: false,
        });
        self.accounts.len() - 1
    }

    pub fn account(&mut self, address: &Address) -> usize {
        if let Some(i) = self.accounts.iter().position(|a| a.address == *address) {
            return i;
        }
        self.read_account(address)
    }

    #[inline(never)]
    fn read_account(&mut self, address: &Address) -> usize {
        let e = self.env;
        let stored: Option<StoredAccount> = if self.live {
            e.storage().persistent().get(&Key::Account(BytesN::from_array(e, address)))
        } else {
            None
        };
        match stored {
            Some(s) => self.add_account(*address, Word::from_bytes(&s.0.to_array()), s.1, s.2.to_array(), None),
            None => {
                if !self.live {
                    self.missing.push((*address, None));
                }
                self.add_account(*address, Word::ZERO, 0, [0; 32], None)
            }
        }
    }

    pub fn code(&mut self, account: usize) -> Rc<Code> {
        if let Some(c) = &self.accounts[account].code {
            return c.clone();
        }
        let hash = self.accounts[account].code_hash;
        let e = self.env;
        let code = if hash == [0; 32] {
            Code::new(Vec::new())
        } else {
            let s: StoredCode = e.storage().persistent().get(&Key::Code(BytesN::from_array(e, &hash))).unwrap();
            Code {
                bytes: to_vec(&s.0),
                jumps: to_vec(&s.1),
            }
        };
        let code = Rc::new(code);
        self.accounts[account].code = Some(code.clone());
        code
    }

    /// An account Ethereum treats as if it did not exist.
    pub fn is_empty(&self, account: usize) -> bool {
        let a = &self.accounts[account];
        a.nonce == 0 && a.balance.is_zero() && a.code_hash == [0; 32]
    }

    fn place(&self, account: usize, key: &Word) -> usize {
        let mix = key.0[0] ^ key.0[1] ^ key.0[3] ^ (account as u64) << 3;
        (mix ^ mix >> 32 ^ mix >> 17) as usize & (self.index.len() - 1)
    }

    pub fn add_slot(&mut self, account: usize, key: Word, value: Word) -> usize {
        self.slots.push(Slot {
            account,
            key,
            original: value,
            value,
            warm: false,
        });
        if self.slots.len() * 2 > self.index.len() {
            self.index = vec![0; self.index.len() * 2];
            for i in 0..self.slots.len() {
                self.enter(i);
            }
        } else {
            self.enter(self.slots.len() - 1);
        }
        self.slots.len() - 1
    }

    fn enter(&mut self, slot: usize) {
        let mut at = self.place(self.slots[slot].account, &self.slots[slot].key);
        while self.index[at] != 0 {
            at = (at + 1) & (self.index.len() - 1);
        }
        self.index[at] = slot as u16 + 1;
    }

    pub fn slot(&mut self, account: usize, key: Word) -> usize {
        let mut at = self.place(account, &key);
        while self.index[at] != 0 {
            let i = self.index[at] as usize - 1;
            if self.slots[i].key == key && self.slots[i].account == account {
                return i;
            }
            at = (at + 1) & (self.index.len() - 1);
        }
        self.read_slot(account, key)
    }

    #[inline(never)]
    fn read_slot(&mut self, account: usize, key: Word) -> usize {
        let e = self.env;
        let created = self.accounts[account].created;
        if !self.live && !created {
            self.missing.push((self.accounts[account].address, Some(key)));
        }
        let stored: Option<BytesN<32>> = if self.live && !created {
            let address = BytesN::from_array(e, &self.accounts[account].address);
            e.storage()
                .persistent()
                .get(&Key::Slot(address, BytesN::from_array(e, &key.to_bytes())))
        } else {
            None
        };
        self.add_slot(account, key, stored.map_or(Word::ZERO, |v| Word::from_bytes(&v.to_array())))
    }

    /// Marks an account as used in this transaction. Returns true if it already was.
    pub fn warm_account(&mut self, account: usize) -> bool {
        let was = self.accounts[account].warm;
        if !was {
            self.accounts[account].warm = true;
            self.journal.push(Undo::ColdAccount(account));
        }
        was
    }

    pub fn warm_slot(&mut self, slot: usize) -> bool {
        let was = self.slots[slot].warm;
        if !was {
            self.slots[slot].warm = true;
            self.journal.push(Undo::ColdSlot(slot));
        }
        was
    }

    pub fn set_balance(&mut self, account: usize, value: Word) {
        let a = &mut self.accounts[account];
        self.journal.push(Undo::Balance(account, a.balance));
        a.balance = value;
        a.changed = true;
    }

    pub fn set_nonce(&mut self, account: usize, value: u64) {
        let a = &mut self.accounts[account];
        self.journal.push(Undo::Nonce(account, a.nonce));
        a.nonce = value;
        a.changed = true;
    }

    pub fn set_code(&mut self, account: usize, code: Vec<u8>) {
        self.journal.push(Undo::Code(account));
        let hash = keccak(self.env, &code);
        let a = &mut self.accounts[account];
        a.code_hash = if code.is_empty() { [0; 32] } else { hash };
        a.code = Some(Rc::new(Code::new(code)));
        a.changed = true;
    }

    pub fn set_slot(&mut self, slot: usize, value: Word) {
        let s = &mut self.slots[slot];
        self.journal.push(Undo::Slot(slot, s.value));
        s.value = value;
    }

    pub fn mark_created(&mut self, account: usize) {
        self.journal.push(Undo::Created(account));
        self.accounts[account].created = true;
    }

    pub fn mark_destroyed(&mut self, account: usize) {
        if !self.accounts[account].destroyed {
            self.journal.push(Undo::Destroyed(account));
            self.accounts[account].destroyed = true;
        }
    }

    pub fn transient(&self, account: usize, key: Word) -> Word {
        self.transient
            .iter()
            .find(|t| t.account == account && t.key == key)
            .map_or(Word::ZERO, |t| t.value)
    }

    pub fn set_transient(&mut self, account: usize, key: Word, value: Word) {
        let at = self
            .transient
            .iter()
            .position(|t| t.account == account && t.key == key)
            .unwrap_or_else(|| {
                self.transient.push(Transient {
                    account,
                    key,
                    value: Word::ZERO,
                });
                self.transient.len() - 1
            });
        self.journal.push(Undo::Transient(at, self.transient[at].value));
        self.transient[at].value = value;
    }

    /// Moves test ether between accounts. Returns false if the sender cannot cover it.
    pub fn transfer(&mut self, from: usize, to: usize, value: Word) -> bool {
        if value.is_zero() {
            return true;
        }
        let have = self.accounts[from].balance;
        if have.lt(&value) {
            return false;
        }
        self.set_balance(from, have.sub(value));
        self.set_balance(to, self.accounts[to].balance.add(value));
        true
    }

    pub fn checkpoint(&self) -> Checkpoint {
        Checkpoint {
            journal: self.journal.len(),
            logs: self.logs.len(),
            payouts: self.payouts.len(),
            refund: self.refund,
        }
    }

    pub fn undo_to(&mut self, c: Checkpoint) {
        while self.journal.len() > c.journal {
            match self.journal.pop().unwrap() {
                Undo::Balance(i, v) => self.accounts[i].balance = v,
                Undo::Nonce(i, v) => self.accounts[i].nonce = v,
                Undo::Code(i) => {
                    self.accounts[i].code_hash = [0; 32];
                    self.accounts[i].code = None;
                }
                Undo::Slot(i, v) => self.slots[i].value = v,
                Undo::Transient(i, v) => self.transient[i].value = v,
                Undo::ColdAccount(i) => self.accounts[i].warm = false,
                Undo::ColdSlot(i) => self.slots[i].warm = false,
                Undo::Created(i) => self.accounts[i].created = false,
                Undo::Destroyed(i) => self.accounts[i].destroyed = false,
            }
        }
        self.logs.truncate(c.logs);
        self.payouts.truncate(c.payouts);
        self.refund = c.refund;
    }

    /// Clears accounts that destroyed themselves in the transaction that created them.
    pub fn finish(&mut self) {
        for i in 0..self.accounts.len() {
            if !self.accounts[i].destroyed {
                continue;
            }
            let a = &mut self.accounts[i];
            a.balance = Word::ZERO;
            a.nonce = 0;
            a.code_hash = [0; 32];
            a.code = None;
            for s in self.slots.iter_mut().filter(|s| s.account == i) {
                s.value = Word::ZERO;
            }
        }
    }

    /// Writes what changed to Stellar storage, publishes the logs as events and makes the payouts.
    pub fn save(&self) {
        let e = self.env;
        let store = e.storage().persistent();
        for (i, a) in self.accounts.iter().enumerate().filter(|(_, a)| a.changed) {
            let key = Key::Account(BytesN::from_array(e, &a.address));
            if self.is_empty(i) {
                store.remove(&key);
                continue;
            }
            if let (Some(code), true) = (&a.code, a.created) {
                store_code(e, code);
            }
            let hash = BytesN::from_array(e, &a.code_hash);
            store.set(&key, &StoredAccount(BytesN::from_array(e, &a.balance.to_bytes()), a.nonce, hash));
        }
        for s in self.slots.iter().filter(|s| s.value != s.original) {
            let address = BytesN::from_array(e, &self.accounts[s.account].address);
            let key = Key::Slot(address, BytesN::from_array(e, &s.key.to_bytes()));
            if s.value.is_zero() {
                store.remove(&key);
            } else {
                store.set(&key, &BytesN::from_array(e, &s.value.to_bytes()));
            }
        }
        for l in &self.logs {
            let mut topics = soroban_sdk::Vec::<BytesN<32>>::new(e);
            for t in &l.topics {
                topics.push_back(BytesN::from_array(e, &t.to_bytes()));
            }
            #[allow(deprecated)]
            e.events().publish(
                (symbol_short!("log"), BytesN::from_array(e, &l.address), topics),
                Bytes::from_slice(e, &l.data),
            );
        }
        if !self.payouts.is_empty() {
            let xlm: StellarAddress = e.storage().instance().get(&Key::Xlm).unwrap();
            for p in &self.payouts {
                p.send(e, &xlm);
            }
        }
    }
}
