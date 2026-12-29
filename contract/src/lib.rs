#![no_std]
//! Runs Ethereum contracts on Stellar without changing them.
extern crate alloc;

pub mod gas;
pub mod instructions;
pub mod machine;
pub mod precompile;
pub mod stellar;
pub mod tx;
pub mod word;
pub mod world;

use alloc::vec::Vec;
use machine::{Block, Invalid, Machine, Rules, Transaction};
use soroban_sdk::token::TokenClient;
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Bytes, BytesN, Env};
use stellar::Asset;
use word::Word;
use world::{keccak, store_code, to_vec, Code, Key, World};

/// STELLAR on a phone keypad. A signature for this network is useless on Ethereum, and the reverse.
pub const CHAIN_ID: u64 = 7835527;
const MAX_GAS: u64 = 30_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    Unreadable = 1,
    WrongNetwork = 2,
    WrongNonce = 3,
    NotEnoughBalance = 4,
    NotEnoughGas = 5,
    BadFee = 6,
    TooBig = 7,
    BadAmount = 8,
}

impl From<Invalid> for Error {
    fn from(i: Invalid) -> Error {
        match i {
            Invalid::Nonce => Error::WrongNonce,
            Invalid::Balance => Error::NotEnoughBalance,
            Invalid::Gas => Error::NotEnoughGas,
            Invalid::Fee => Error::BadFee,
            Invalid::TooBig => Error::TooBig,
        }
    }
}

/// What a transaction did, in the terms Ethereum uses.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Receipt {
    pub ok: bool,
    pub gas_used: u64,
    pub output: Bytes,
    /// Hash of every event, computed the way Ethereum does, so two runs can be compared.
    pub logs_hash: BytesN<32>,
    pub log_count: u32,
    pub from: BytesN<20>,
    pub created: Option<BytesN<20>>,
}

/// A receipt, plus any state the run needed that the caller did not supply. Trust the receipt
/// only when nothing is missing.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Replayed {
    pub receipt: Receipt,
    pub missing: soroban_sdk::Vec<(BytesN<20>, Option<BytesN<32>>)>,
}

/// The surroundings of a past Ethereum transaction.
#[contracttype]
#[derive(Clone)]
pub struct PastBlock {
    pub base_fee: BytesN<32>,
    pub blob_base_fee: BytesN<32>,
    pub chain_id: u64,
    pub coinbase: BytesN<20>,
    pub gas_limit: u64,
    pub number: u64,
    pub random: BytesN<32>,
    pub rules: u32,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct PastAccount(pub BytesN<20>, pub BytesN<32>, pub u64, pub BytesN<32>);

#[contracttype]
#[derive(Clone)]
pub struct PastSlot(pub BytesN<20>, pub BytesN<32>, pub BytesN<32>);

#[contract]
pub struct Evm;

/// The block a transaction sees. Fees go to whoever delivered it.
fn here(e: &Env, deliverer: [u8; 20]) -> Block {
    let l = e.ledger();
    let mut seed = l.sequence().to_be_bytes().to_vec();
    seed.extend_from_slice(&l.timestamp().to_be_bytes());
    Block {
        rules: Rules::Osaka,
        chain_id: CHAIN_ID,
        number: l.sequence() as u64,
        timestamp: l.timestamp(),
        coinbase: deliverer,
        gas_limit: MAX_GAS,
        base_fee: Word::ZERO,
        blob_base_fee: Word::ONE,
        random: Word::from_bytes(&keccak(e, &seed)),
    }
}

fn receipt(e: &Env, m: &Machine, from: &[u8; 20], r: machine::Receipt) -> Receipt {
    Receipt {
        ok: r.ok,
        gas_used: r.gas_used,
        output: Bytes::from_slice(e, &r.output),
        logs_hash: BytesN::from_array(e, &keccak(e, &tx::encode_logs(&m.world.logs))),
        log_count: m.world.logs.len() as u32,
        from: BytesN::from_array(e, from),
        created: r.created.map(|a| BytesN::from_array(e, &a)),
    }
}

/// A call that needs no Ethereum signature: a preview, or one approved with a Stellar account.
fn call(e: &Env, from: [u8; 20], to: Option<BytesN<20>>, value: BytesN<32>, data: Bytes, save: bool) -> Result<Receipt, Error> {
    let mut world = World::new(e, true);
    let account = world.account(&from);
    let nonce = world.accounts[account].nonce;
    let mut m = Machine::new(e, world, here(e, [0; 20]));
    let r = m.transact(Transaction {
        from,
        to: to.map(|a| a.to_array()),
        nonce,
        value: Word::from_bytes(&value.to_array()),
        data: to_vec(&data),
        gas_limit: MAX_GAS,
        max_fee: Word::ZERO,
        priority_fee: Word::ZERO,
        access_list: Vec::new(),
    })?;
    if save {
        m.world.save();
    }
    Ok(receipt(e, &m, &from, r))
}

#[contractimpl]
impl Evm {
    /// `xlm` is the Stellar contract for XLM on this network.
    pub fn __constructor(e: Env, xlm: Address) {
        e.storage().instance().set(&Key::Xlm, &xlm);
        let mut world = World::new(&e, true);
        stellar::place_gateway(&e, &mut world);
        world.save();
    }

    /// Runs a transaction exactly as an Ethereum wallet signed it. Anyone may deliver it, and any fee
    /// the signer offered goes to the Ethereum address the deliverer names.
    pub fn execute(e: Env, raw: Bytes, deliverer: BytesN<20>) -> Result<Receipt, Error> {
        let s = tx::parse(&to_vec(&raw)).ok_or(Error::Unreadable)?;
        if s.chain_id != Some(CHAIN_ID) {
            return Err(Error::WrongNetwork);
        }
        let from = s.signer(&e);
        let mut m = Machine::new(&e, World::new(&e, true), here(&e, deliverer.to_array()));
        let r = m.transact(s.into_transaction(from))?;
        m.world.save();
        Ok(receipt(&e, &m, &from, r))
    }

    /// Lets a Stellar account use Ethereum contracts, from the address `address_of` gives it.
    pub fn call(e: Env, from: Address, to: Option<BytesN<20>>, value: BytesN<32>, data: Bytes) -> Result<Receipt, Error> {
        from.require_auth();
        call(&e, stellar::address_of(&e, &from), to, value, data, true)
    }

    /// Shows what a call would do. Nothing is saved.
    pub fn view(e: Env, from: BytesN<20>, to: Option<BytesN<20>>, value: BytesN<32>, data: Bytes) -> Result<Receipt, Error> {
        call(&e, from.to_array(), to, value, data, false)
    }

    /// Moves XLM or any other Stellar token in, for an Ethereum address to use.
    pub fn deposit(e: Env, from: Address, token: Address, to: BytesN<20>, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let (client, me) = (TokenClient::new(&e, &token), e.current_contract_address());
        let before = client.balance(&me);
        client.transfer(&from, &me, &amount);
        // Some tokens keep a cut, so only what really arrived counts.
        let arrived = client.balance(&me) - before;
        if arrived <= 0 || arrived > amount {
            return Err(Error::BadAmount);
        }
        let mut world = World::new(&e, true);
        let xlm: Address = e.storage().instance().get(&Key::Xlm).unwrap();
        if token == xlm {
            stellar::deposit_xlm(&mut world, &to.to_array(), arrived);
        } else {
            stellar::deposit_token(&e, &mut world, &token, &to.to_array(), arrived);
        }
        world.save();
        Ok(())
    }

    /// Gives a Stellar token its ERC-20 address. Anyone may ask, and the answer is always the same.
    pub fn link_token(e: Env, token: Address) -> BytesN<20> {
        let mut world = World::new(&e, true);
        let account = stellar::place_token(&e, &mut world, &token);
        world.save();
        BytesN::from_array(&e, &world.accounts[account].address)
    }

    /// Gives a Stellar price feed (SEP-40) an address where it answers like a Chainlink feed.
    pub fn link_feed(e: Env, oracle: Address, asset: Asset) -> BytesN<20> {
        let mut world = World::new(&e, true);
        let account = stellar::place_feed(&e, &mut world, &oracle, &asset);
        world.save();
        BytesN::from_array(&e, &world.accounts[account].address)
    }

    /// The Ethereum address a Stellar account acts from.
    pub fn address_of(e: Env, who: Address) -> BytesN<20> {
        BytesN::from_array(&e, &stellar::address_of(&e, &who))
    }

    /// Stores contract code under its own hash. Safe for anyone to call, since the hash fixes the content.
    pub fn put_code(e: Env, code: Bytes) -> BytesN<32> {
        BytesN::from_array(&e, &store_code(&e, &Code::new(to_vec(&code))))
    }

    /// Runs a past Ethereum transaction again from the state it started with. Nothing is saved.
    pub fn replay(
        e: Env,
        block: PastBlock,
        raw: Bytes,
        accounts: soroban_sdk::Vec<PastAccount>,
        slots: soroban_sdk::Vec<PastSlot>,
    ) -> Result<Replayed, Error> {
        let s = tx::parse(&to_vec(&raw)).ok_or(Error::Unreadable)?;
        let from = s.signer(&e);
        let mut world = World::new(&e, false);
        for a in accounts {
            world.add_account(a.0.to_array(), Word::from_bytes(&a.1.to_array()), a.2, a.3.to_array(), None);
        }
        for s in slots {
            let account = world.account(&s.0.to_array());
            world.add_slot(account, Word::from_bytes(&s.1.to_array()), Word::from_bytes(&s.2.to_array()));
        }
        let block = Block {
            rules: match block.rules {
                0 => Rules::Cancun,
                1 => Rules::Prague,
                _ => Rules::Osaka,
            },
            chain_id: block.chain_id,
            number: block.number,
            timestamp: block.timestamp,
            coinbase: block.coinbase.to_array(),
            gas_limit: block.gas_limit,
            base_fee: Word::from_bytes(&block.base_fee.to_array()),
            blob_base_fee: Word::from_bytes(&block.blob_base_fee.to_array()),
            random: Word::from_bytes(&block.random.to_array()),
        };
        let mut m = Machine::new(&e, world, block);
        let r = m.transact(s.into_transaction(from))?;
        let mut missing = soroban_sdk::Vec::new(&e);
        for (address, key) in m.world.missing.iter().filter(|a| !precompile::is_one(m.block.rules, &a.0)) {
            missing.push_back((BytesN::from_array(&e, address), key.map(|k| BytesN::from_array(&e, &k.to_bytes()))));
        }
        Ok(Replayed {
            receipt: receipt(&e, &m, &from, r),
            missing,
        })
    }

    pub fn account(e: Env, address: BytesN<20>) -> (BytesN<32>, u64, BytesN<32>) {
        let mut w = World::new(&e, true);
        let i = w.account(&address.to_array());
        let a = &w.accounts[i];
        (
            BytesN::from_array(&e, &a.balance.to_bytes()),
            a.nonce,
            BytesN::from_array(&e, &a.code_hash),
        )
    }

    pub fn code(e: Env, address: BytesN<20>) -> Bytes {
        let mut w = World::new(&e, true);
        let i = w.account(&address.to_array());
        Bytes::from_slice(&e, &w.code(i).bytes)
    }
}
