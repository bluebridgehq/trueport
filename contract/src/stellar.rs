//! Where Ethereum contracts meet Stellar.
//!
//! * XLM is the network's own coin, the way ether is on Ethereum.
//! * Any Stellar token, USDC for example, looks like an ordinary ERC-20 token.
//! * Any Stellar price feed looks like a Chainlink feed.
//!
//! Each of these sits at an address worked out from what it points to, so nobody has to approve a
//! listing and nobody can swap one for another. The account there holds a short note instead of code.
//! It starts with a byte that Ethereum forbids for new contracts, so a contract can never forge one.
use crate::instructions::Stop;
use crate::machine::{Machine, Message};
use crate::word::Word;
use crate::world::{keccak, to_vec, Address, Code, Log, World};
use alloc::{vec, vec::Vec};
use soroban_sdk::token::TokenClient;
use soroban_sdk::xdr::{FromXdr, ToXdr};
use soroban_sdk::{contracttype, vec as list, Address as StellarAddress, Bytes, Env, IntoVal, InvokeError, String, Symbol};

/// "STELLAR" followed by zeros. Sending XLM here takes it back out to a Stellar account.
pub const GATEWAY: Address = *b"STELLAR\0\0\0\0\0\0\0\0\0\0\0\0\0";

const MARK: &[u8] = b"\xefSTELLAR";
const GATEWAY_NOTE: u8 = 0;
const TOKEN_NOTE: u8 = 1;
const FEED_NOTE: u8 = 2;

/// XLM has 7 decimals and Ethereum's coin has 18.
const WEI_PER_STROOP: u64 = 100_000_000_000;

const TRANSFER: Word = Word([0x28f55a4df523b3ef, 0x952ba7f163c4a116, 0x69c2b068fc378daa, 0xddf252ad1be2c89b]);
const APPROVAL: Word = Word([0x5b200ac8c7c3b925, 0xdd0314c0f7b2291e, 0x5bd14f71427d1e84, 0x8c5be1e5ebec7d5b]);

/// What a price feed reports on, as Stellar's price feed standard (SEP-40) defines it.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Asset {
    Stellar(StellarAddress),
    Other(Symbol),
}

#[contracttype]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Stellar tokens that a finished transaction pays out.
pub struct Payout {
    /// None for XLM.
    token: Option<StellarAddress>,
    to: Vec<u8>,
    amount: i128,
}

impl Payout {
    pub fn send(&self, e: &Env, xlm: &StellarAddress) {
        let to = StellarAddress::from_string(&String::from_bytes(e, &self.to));
        let token = self.token.as_ref().unwrap_or(xlm);
        TokenClient::new(e, token).transfer(&e.current_contract_address(), &to, &self.amount);
    }
}

fn note(kind: u8, target: &Bytes) -> Vec<u8> {
    let mut b = MARK.to_vec();
    b.push(kind);
    b.extend_from_slice(&to_vec(target));
    b
}

fn read_note(code: &Code) -> Option<(u8, &[u8])> {
    let rest = code.bytes.strip_prefix(MARK)?;
    Some((*rest.first()?, &rest[1..]))
}

/// The Ethereum address of a Stellar account or contract.
pub fn address_of(e: &Env, who: &StellarAddress) -> Address {
    Word::from_bytes(&keccak(e, &to_vec(&who.to_xdr(e)))).to_address()
}

fn place(world: &mut World, address: Address, note: Vec<u8>) -> usize {
    let account = world.account(&address);
    if world.accounts[account].code_hash == [0; 32] {
        world.mark_created(account);
        world.set_nonce(account, 1);
        world.set_code(account, note);
    }
    account
}

fn place_by_hash(e: &Env, world: &mut World, note: Vec<u8>) -> usize {
    let address = Word::from_bytes(&keccak(e, &note)).to_address();
    place(world, address, note)
}

pub fn place_gateway(e: &Env, world: &mut World) {
    place(world, GATEWAY, note(GATEWAY_NOTE, &Bytes::new(e)));
}

pub fn place_token(e: &Env, world: &mut World, token: &StellarAddress) -> usize {
    place_by_hash(e, world, note(TOKEN_NOTE, &token.to_xdr(e)))
}

pub fn place_feed(e: &Env, world: &mut World, oracle: &StellarAddress, asset: &Asset) -> usize {
    place_by_hash(e, world, note(FEED_NOTE, &(oracle.clone(), asset.clone()).to_xdr(e)))
}

pub fn deposit_xlm(world: &mut World, to: &Address, amount: i128) {
    let account = world.account(to);
    let more = Word::from_i128(amount).mul(Word::new(WEI_PER_STROOP));
    world.set_balance(account, world.accounts[account].balance.add(more));
}

pub fn deposit_token(e: &Env, world: &mut World, token: &StellarAddress, to: &Address, amount: i128) {
    let account = place_token(e, world, token);
    let amount = Word::from_i128(amount);
    let (supply, balance) = (world.slot(account, SUPPLY), world.slot(account, balance_key(to)));
    world.set_slot(supply, world.slots[supply].value.add(amount));
    world.set_slot(balance, world.slots[balance].value.add(amount));
    log(world, account, TRANSFER, &[0; 20], to, amount);
}

const SUPPLY: Word = Word([0, 0, 0, 2 << 56]);

fn balance_key(owner: &Address) -> Word {
    let mut key = Word::from_address(owner);
    key.0[3] = 1 << 56;
    key
}

fn allowance_key(e: &Env, owner: &Address, spender: &Address) -> Word {
    Word::from_bytes(&keccak(e, &[&owner[..], &spender[..]].concat()))
}

fn log(world: &mut World, account: usize, event: Word, from: &Address, to: &Address, amount: Word) {
    let topics = vec![event, Word::from_address(from), Word::from_address(to)];
    let address = world.accounts[account].address;
    world.logs.push(Log {
        address,
        topics,
        data: amount.to_bytes().to_vec(),
    });
}

struct Input<'a>(&'a [u8]);

impl Input<'_> {
    fn word(&self, i: usize) -> Option<Word> {
        Some(Word::from_bytes(self.0.get(32 * i..)?.first_chunk()?))
    }

    fn address(&self, i: usize) -> Option<Address> {
        self.word(i).filter(|w| w.bits() <= 160).map(Word::to_address)
    }

    /// A Stellar address written out as text. They are always 56 characters long.
    fn stellar_address(&self, i: usize) -> Option<Vec<u8>> {
        let at = self.word(i)?.small().filter(|at| *at < 1 << 20)? as usize;
        let rest = self.0.get(at..)?;
        if Word::from_bytes(rest.first_chunk()?) != Word::new(56) {
            return None;
        }
        Some(rest.get(32..88)?.to_vec())
    }
}

fn text(s: &[u8]) -> Vec<u8> {
    let mut out = Word::new(32).to_bytes().to_vec();
    out.extend_from_slice(&Word::new(s.len() as u64).to_bytes());
    out.extend_from_slice(s);
    out.resize(64 + s.len().div_ceil(32) * 32, 0);
    out
}

fn words(all: &[Word]) -> Vec<u8> {
    all.iter().flat_map(|w| w.to_bytes()).collect()
}

type Answer = (Stop, Vec<u8>);

fn done(output: Vec<u8>) -> Answer {
    (Stop::Done, output)
}

/// Refuses with a message that wallets and explorers know how to show.
fn refuse(why: &str) -> Answer {
    let mut out = vec![0x08, 0xc3, 0x79, 0xa0];
    out.extend_from_slice(&text(why.as_bytes()));
    (Stop::Revert, out)
}

/// Answers a call to one of the Stellar addresses. Returns None for every other account.
pub fn answer(m: &mut Machine, call: &Message, gas: &mut u64) -> Option<Answer> {
    // This looks at the account's own code. A contract that borrows the note with a delegate call would
    // otherwise be paid real money for balances it wrote into its own storage.
    let code = m.world.code(call.account);
    let (kind, target) = read_note(&code)?;
    let price = 5000;
    if *gas < price {
        return Some((Stop::Fail, Vec::new()));
    }
    *gas -= price;
    let Some((selector, input)) = call.data.split_first_chunk::<4>() else {
        return Some(refuse("Nothing to do"));
    };
    let (selector, input) = (u32::from_be_bytes(*selector), Input(input));
    let target = Bytes::from_slice(m.env, target);
    if kind == GATEWAY_NOTE {
        return Some(gateway(m, call, selector, input));
    }
    if !call.value.is_zero() {
        return Some(refuse("This address does not take XLM"));
    }
    let answered = if kind == TOKEN_NOTE {
        StellarAddress::from_xdr(m.env, &target)
            .ok()
            .and_then(|t| token(m, call, &t, selector, input))
    } else {
        <(StellarAddress, Asset)>::from_xdr(m.env, &target)
            .ok()
            .and_then(|(o, a)| feed(m.env, &o, &a, selector))
    };
    Some(answered.unwrap_or_else(|| refuse("No such function")))
}

fn gateway(m: &mut Machine, call: &Message, selector: u32, input: Input) -> Answer {
    // withdraw(string)
    let to = if selector == 0x31fb67c2 { input.stellar_address(0) } else { None };
    let Some(to) = to else {
        return refuse("Call withdraw with a Stellar address");
    };
    let (amount, dust) = call.value.div_rem(Word::new(WEI_PER_STROOP));
    let amount = match amount.to_i128() {
        Some(a) if a > 0 && dust.is_zero() && !call.read_only => a,
        _ => return refuse("Send a whole number of stroops"),
    };
    let left = m.world.accounts[call.account].balance.sub(call.value);
    m.world.set_balance(call.account, left);
    m.world.payouts.push(Payout { token: None, to, amount });
    done(Vec::new())
}

fn token(m: &mut Machine, call: &Message, token: &StellarAddress, selector: u32, input: Input) -> Option<Answer> {
    let me = call.account;
    let e = m.env;
    let world = &mut m.world;
    let mut read = |key: Word| {
        let s = world.slot(me, key);
        done(words(&[world.slots[s].value]))
    };
    let name = |s: String| {
        let mut b = vec![0; s.len() as usize];
        s.copy_into_slice(&mut b);
        done(text(&b))
    };
    match selector {
        // Reading.
        0x06fdde03 => return Some(name(TokenClient::new(e, token).name())),
        0x95d89b41 => return Some(name(TokenClient::new(e, token).symbol())),
        0x313ce567 => return Some(done(words(&[Word::new(TokenClient::new(e, token).decimals() as u64)]))),
        0x18160ddd => return Some(read(SUPPLY)),
        0x70a08231 => return Some(read(balance_key(&input.address(0)?))),
        0xdd62ed3e => return Some(read(allowance_key(e, &input.address(0)?, &input.address(1)?))),
        _ => {}
    }
    if call.read_only {
        return Some((Stop::Fail, Vec::new()));
    }
    let yes = done(words(&[Word::ONE]));
    match selector {
        // approve(address,uint256)
        0x095ea7b3 => {
            let (spender, amount) = (input.address(0)?, input.word(1)?);
            let s = world.slot(me, allowance_key(e, &call.caller, &spender));
            world.set_slot(s, amount);
            log(world, me, APPROVAL, &call.caller, &spender, amount);
            Some(yes)
        }
        // transfer(address,uint256)
        0xa9059cbb => Some(shift(world, me, &call.caller, &input.address(0)?, input.word(1)?).unwrap_or(yes)),
        // transferFrom(address,address,uint256)
        0x23b872dd => {
            let (from, to, amount) = (input.address(0)?, input.address(1)?, input.word(2)?);
            let s = world.slot(me, allowance_key(e, &from, &call.caller));
            let allowed = world.slots[s].value;
            if allowed.lt(&amount) {
                return Some(refuse("Not allowed to move that much"));
            }
            if allowed != Word::MAX {
                world.set_slot(s, allowed.sub(amount));
            }
            Some(shift(world, me, &from, &to, amount).unwrap_or(yes))
        }
        // withdraw(string,uint256)
        0x30b39a62 => {
            let (to, amount) = (input.stellar_address(0)?, input.word(1)?);
            if let Some(refusal) = shift(world, me, &call.caller, &[0; 20], amount) {
                return Some(refusal);
            }
            let amount = amount.to_i128()?;
            let zero = world.slot(me, balance_key(&[0; 20]));
            let supply = world.slot(me, SUPPLY);
            world.set_slot(zero, world.slots[zero].value.sub(Word::from_i128(amount)));
            world.set_slot(supply, world.slots[supply].value.sub(Word::from_i128(amount)));
            world.payouts.push(Payout {
                token: Some(token.clone()),
                to,
                amount,
            });
            Some(done(Vec::new()))
        }
        _ => None,
    }
}

/// Moves a balance. Returns a refusal if the owner does not have enough.
fn shift(world: &mut World, token: usize, from: &Address, to: &Address, amount: Word) -> Option<Answer> {
    let (a, b) = (world.slot(token, balance_key(from)), world.slot(token, balance_key(to)));
    let have = world.slots[a].value;
    if have.lt(&amount) {
        return Some(refuse("Not enough balance"));
    }
    world.set_slot(a, have.sub(amount));
    world.set_slot(b, world.slots[b].value.add(amount));
    log(world, token, TRANSFER, from, to, amount);
    None
}

/// Prices are given with 8 decimals, which is what Ethereum apps expect of a dollar price.
fn feed(e: &Env, oracle: &StellarAddress, asset: &Asset, selector: u32) -> Option<Answer> {
    match selector {
        0x313ce567 => return Some(done(words(&[Word::new(8)]))),
        0x54fd4d50 => return Some(done(words(&[Word::ONE]))),
        0x7284e416 => return Some(done(text(b"Stellar price feed"))),
        // latestRoundData(), latestAnswer()
        0xfeaf968c | 0x50d25bcd => {}
        _ => return None,
    }
    let args = list![e, asset.into_val(e)];
    let last = e.try_invoke_contract::<Option<PriceData>, InvokeError>(oracle, &Symbol::new(e, "lastprice"), args);
    let scale = e.try_invoke_contract::<u32, InvokeError>(oracle, &Symbol::new(e, "decimals"), list![e]);
    let (Ok(Ok(Some(last))), Ok(Ok(scale))) = (last, scale) else {
        return Some(refuse("The price feed has no price"));
    };
    if last.price <= 0 || scale > 30 {
        return Some(refuse("The price feed has no price"));
    }
    let answer = if scale >= 8 {
        last.price / 10i128.pow(scale - 8)
    } else {
        last.price.checked_mul(10i128.pow(8 - scale))?
    };
    let (answer, time) = (Word::from_i128(answer), Word::new(last.timestamp));
    Some(done(if selector == 0x50d25bcd {
        words(&[answer])
    } else {
        words(&[time, answer, time, time, time])
    }))
}
