//! A second opinion for Stellar pools rewritten from Balancer's. The pool describes the trade it just made, the original
//! Ethereum contract makes the same trade, and if the two disagree the whole transaction is cancelled.
#![no_std]
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, symbol_short, vec, Address, Bytes, BytesN, Env, IntoVal};

/// What a pool did with one of the two tokens, in that token's smallest unit.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Side {
    pub token: Address,
    /// The token's share of the pool, out of 10,000,000.
    pub weight: i128,
    /// How many of the original's units, which have 18 decimals, make one of this token's.
    pub scale: i128,
    pub amount: i128,
    /// What the pool's books said before the trade, and what they say now.
    pub before: i128,
    pub after: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Trade {
    pub sold: Side,
    pub bought: Side,
    /// Whether the trader named the amount to receive, instead of the amount to pay.
    pub exact_out: bool,
    /// The pool's fee, out of 10,000,000.
    pub fee: i128,
}

/// What Verbatim answers with.
#[contracttype]
pub struct Receipt {
    pub created: Option<BytesN<20>>,
    pub from: BytesN<20>,
    pub gas_used: u64,
    pub log_count: u32,
    pub logs_hash: BytesN<32>,
    pub ok: bool,
    pub output: Bytes,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The trade makes no sense, such as an amount below zero.
    BadTrade = 1,
    /// The original would not have made this trade.
    OriginalRefused = 2,
    /// The original would have paid or charged a different amount.
    AmountDiffers = 3,
    /// The original's books would say something else afterwards.
    BooksDiffer = 4,
}

#[contracttype]
enum Key {
    Verbatim,
    Original,
}

/// trade((uint256,uint256),(uint256,uint256),bool,bool,uint256,uint256)
const TRADE: [u8; 4] = [0xcb, 0x4e, 0x9d, 0x09];
/// Balancer's weights add up to at most 50, with 18 decimals.
const WEIGHT: i128 = 5_000_000_000_000;
const FEE: i128 = 100_000_000_000;

#[contract]
pub struct Guard;

#[contractimpl]
impl Guard {
    /// `original` is the address of SecondOpinion.sol inside Verbatim. Neither can be changed later.
    pub fn __constructor(e: Env, verbatim: Address, original: BytesN<20>) {
        e.storage().instance().set(&Key::Verbatim, &verbatim);
        e.storage().instance().set(&Key::Original, &original);
    }

    /// A pool calls this at the end of a trade. An error cancels the trade along with everything around it.
    pub fn check(e: Env, trade: Trade) -> Result<(), Error> {
        let Trade {
            sold,
            bought,
            exact_out,
            fee,
        } = &trade;
        let same = sold.token == bought.token;
        let (named, other) = if *exact_out { (bought, sold) } else { (sold, bought) };
        let mut data = Bytes::from_array(&e, &TRADE);
        for (n, scale) in [
            (sold.before, sold.scale),
            (sold.weight, WEIGHT),
            (bought.before, bought.scale),
            (bought.weight, WEIGHT),
            (same as i128, 1),
            (*exact_out as i128, 1),
            (named.amount, named.scale),
            (*fee, FEE),
        ] {
            let n = n.checked_mul(scale).filter(|n| *n >= 0).ok_or(Error::BadTrade)?;
            data.extend_from_array(&[0; 16]);
            data.extend_from_array(&n.to_be_bytes());
        }
        let verbatim: Address = e.storage().instance().get(&Key::Verbatim).unwrap();
        let original: BytesN<20> = e.storage().instance().get(&Key::Original).unwrap();
        let nobody = BytesN::from_array(&e, &[0; 20]);
        let nothing = BytesN::from_array(&e, &[0; 32]);
        let args = vec![&e, nobody.to_val(), Some(original).into_val(&e), nothing.to_val(), data.to_val()];
        let r: Receipt = e.invoke_contract(&verbatim, &symbol_short!("view"), args);
        if !r.ok {
            return Err(Error::OriginalRefused);
        }
        let near = |ours: i128, i: u32, side: &Side| number(&r.output, i).is_some_and(|n| close(ours, n, side));
        if !near(other.amount, 0, other) {
            return Err(Error::AmountDiffers);
        }
        if !near(sold.after, 1, sold) || !near(bought.after, 2, bought) {
            return Err(Error::BooksDiffer);
        }
        Ok(())
    }

    /// Where the original runs: the Verbatim contract, and the address inside it.
    pub fn original(e: Env) -> (Address, BytesN<20>) {
        let s = e.storage().instance();
        (s.get(&Key::Verbatim).unwrap(), s.get(&Key::Original).unwrap())
    }
}

/// The nth number in an Ethereum answer, if it fits.
fn number(answer: &Bytes, i: u32) -> Option<i128> {
    let mut word = [0; 32];
    answer.slice(i * 32..i * 32 + 32).copy_into_slice(&mut word);
    let (high, low) = word.split_at(16);
    let n = i128::from_be_bytes(low.try_into().unwrap());
    (high.iter().all(|b| *b == 0) && n >= 0).then_some(n)
}

/// A Stellar token has fewer decimals than the original counts in, so the last few digits can differ from rounding.
fn close(ours: i128, original: i128, side: &Side) -> bool {
    let slack = 2 + side.before / 1_000_000_000;
    (ours - original / side.scale).abs() <= slack
}
