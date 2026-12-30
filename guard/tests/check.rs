//! The guard against Balancer's real code, running inside Verbatim. What a pool should pay is worked out here from
//! Balancer's published formula, not by asking the original.
use guard::{Error, Guard, GuardClient, Side, Trade};
use soroban_sdk::testutils::{Address as _, EnvTestConfig};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Bytes, BytesN, Env};
use verbatim::{Evm, EvmClient};

const ONE: i128 = 10_000_000;
const FEE: i128 = 30_000;

struct Setup {
    e: Env,
    evm: EvmClient<'static>,
    guard: GuardClient<'static>,
    original: BytesN<20>,
}

fn bytes(hex: &str) -> Vec<u8> {
    let h = hex.trim().trim_start_matches("0x");
    (0..h.len() / 2)
        .map(|i| u8::from_str_radix(&h[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

fn setup() -> Setup {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths_allowing_non_root_auth();
    e.cost_estimate().budget().reset_unlimited();
    let xlm = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let evm = EvmClient::new(&e, &e.register(Evm, (xlm,)));
    let me = Address::generate(&e);
    let create = |code: &[u8]| {
        let r = evm.call(&me, &None, &BytesN::from_array(&e, &[0; 32]), &Bytes::from_slice(&e, code));
        assert!(r.ok);
        r.created.unwrap()
    };
    let factory = create(&bytes(include_str!("factory.hex")));
    let mut code = bytes(include_str!("../SecondOpinion.hex"));
    code.extend_from_slice(&[0; 12]);
    code.extend_from_slice(&factory.to_array());
    let original = create(&code);
    let guard = GuardClient::new(&e, &e.register(Guard, (evm.address.clone(), original.clone())));
    Setup { evm, guard, original, e }
}

/// Balancer's formulas, from its white paper. Good to about 15 digits.
fn pays(sold: (i128, i128), bought: (i128, i128), amount: i128) -> i128 {
    let kept = amount as f64 * (1.0 - FEE as f64 / ONE as f64);
    let ratio = sold.0 as f64 / (sold.0 as f64 + kept);
    (bought.0 as f64 * (1.0 - ratio.powf(sold.1 as f64 / bought.1 as f64))) as i128
}

fn costs(sold: (i128, i128), bought: (i128, i128), amount: i128) -> i128 {
    let ratio = bought.0 as f64 / (bought.0 - amount) as f64;
    (sold.0 as f64 * (ratio.powf(bought.1 as f64 / sold.1 as f64) - 1.0) / (1.0 - FEE as f64 / ONE as f64)) as i128
}

impl Setup {
    /// A trade done right between two different tokens.
    fn fair(&self, sold: (i128, i128), bought: (i128, i128), amount: i128, exact_out: bool) -> Trade {
        let (paid, got) = if exact_out {
            (costs(sold, bought, amount), amount)
        } else {
            (amount, pays(sold, bought, amount))
        };
        let side = |(before, weight): (i128, i128), amount: i128, after: i128| Side {
            token: Address::generate(&self.e),
            weight,
            scale: 100_000_000_000,
            amount,
            before,
            after,
        };
        Trade {
            sold: side(sold, paid, sold.0 + paid),
            bought: side(bought, got, bought.0 - got),
            exact_out,
            fee: FEE,
        }
    }

    fn says(&self, t: &Trade) -> Option<Error> {
        self.guard.try_check(t).err().map(|e| e.unwrap())
    }
}

#[test]
fn fair_trades_pass() {
    let s = setup();
    for (w, exact_out) in [
        (5, false),
        (5, true),
        (8, false),
        (8, true),
        (2, false),
        (2, true),
        (1, false),
        (9, true),
    ] {
        for (a, b, amount) in [
            (200 * ONE, 20 * ONE, ONE),
            (1_000_000 * ONE, 3_500 * ONE, 77 * ONE + 1),
            (12_345_678_901, 98_765_432_109, 3_333_333),
        ] {
            let t = s.fair((a, w * ONE / 10), (b, ONE - w * ONE / 10), amount, exact_out);
            assert_eq!(s.says(&t), None, "{t:?}");
        }
    }
}

#[test]
fn a_wrong_amount_is_refused() {
    let s = setup();
    for exact_out in [false, true] {
        let t = s.fair((200 * ONE, ONE / 2), (200 * ONE, ONE / 2), ONE, exact_out);
        for off in [-1000, 1000] {
            let mut t = t.clone();
            let side = if exact_out { &mut t.sold } else { &mut t.bought };
            side.amount += off;
            side.after += if exact_out { off } else { -off };
            assert_eq!(s.says(&t), Some(Error::AmountDiffers));
        }
    }
}

#[test]
fn wrong_books_are_refused() {
    let s = setup();
    let t = s.fair((200 * ONE, ONE / 2), (200 * ONE, ONE / 2), ONE, false);
    for off in [-1000, 1000, -ONE] {
        let (mut a, mut b) = (t.clone(), t.clone());
        a.sold.after += off;
        b.bought.after += off;
        assert_eq!(s.says(&a), Some(Error::BooksDiffer));
        assert_eq!(s.says(&b), Some(Error::BooksDiffer));
    }
}

#[test]
fn what_the_original_would_not_do_is_refused() {
    let s = setup();
    let t = s.fair((200 * ONE, ONE / 2), (200 * ONE, ONE / 2), ONE, false);
    // It never takes more than half of what the pool holds, and its fee stops at a tenth.
    let mut big = t.clone();
    big.sold.amount = 101 * ONE;
    assert_eq!(s.says(&big), Some(Error::OriginalRefused));
    let mut dear = t.clone();
    dear.fee = ONE / 5;
    assert_eq!(s.says(&dear), Some(Error::OriginalRefused));
    let mut heavy = t.clone();
    heavy.sold.weight = ONE;
    assert_eq!(s.says(&heavy), Some(Error::OriginalRefused));
}

#[test]
fn nonsense_is_refused() {
    let s = setup();
    let t = s.fair((200 * ONE, ONE / 2), (200 * ONE, ONE / 2), ONE, false);
    type Change = fn(&mut Trade);
    let changes: [Change; 5] = [
        |t| t.sold.amount = -1,
        |t| t.sold.before = i128::MAX,
        |t| t.bought.weight = -ONE,
        |t| t.fee = i128::MIN,
        |t| t.sold.scale = -1,
    ];
    for change in changes {
        let mut t = t.clone();
        change(&mut t);
        assert_eq!(s.says(&t), Some(Error::BadTrade));
    }
}

/// Someone could try to leave the original in a strange state, so that it answers wrongly for everybody else.
#[test]
fn nobody_can_change_the_original() {
    let s = setup();
    let mut data = vec![0xcb, 0x4e, 0x9d, 0x09];
    for n in [200i128, 5, 200, 5, 0, 0, 1]
        .map(|n| n * 1_000_000_000_000_000_000)
        .into_iter()
        .chain([3_000_000_000_000_000])
    {
        data.extend_from_slice(&[0; 16]);
        data.extend_from_slice(&n.to_be_bytes());
    }
    let (data, nothing) = (Bytes::from_slice(&s.e, &data), BytesN::from_array(&s.e, &[0; 32]));
    let to = Some(s.original.clone());
    assert!(s.evm.view(&BytesN::from_array(&s.e, &[0; 20]), &to, &nothing, &data).ok);
    assert!(!s.evm.call(&Address::generate(&s.e), &to, &nothing, &data).ok);
}

#[contracttype]
enum Key {
    Books(u32),
}

/// A small pool with the mistake that cost Comet's users $717,000 in August 2026. It copies both tokens' books, changes
/// the copies, and writes them back one after the other. If both are the same token, the second copy wipes out the first.
#[contract]
struct Pool;

#[contractimpl]
impl Pool {
    pub fn swap(
        e: Env,
        guard: Option<Address>,
        tokens: soroban_sdk::Vec<Address>,
        sold: u32,
        bought: u32,
        amount: i128,
        careful: bool,
    ) -> i128 {
        let books = |i: u32| -> i128 { e.storage().instance().get(&Key::Books(i)).unwrap_or(200 * ONE) };
        let (a, b) = (books(sold), books(bought));
        let paid = pays((a, ONE / 2), (b, ONE / 2), amount);
        e.storage().instance().set(&Key::Books(sold), &(a + amount));
        let b_now = if careful { books(bought) } else { b };
        e.storage().instance().set(&Key::Books(bought), &(b_now - paid));
        if let Some(guard) = guard {
            let side = |i: u32, before: i128, amount: i128| Side {
                token: tokens.get_unchecked(i),
                weight: ONE / 2,
                scale: 100_000_000_000,
                amount,
                before,
                after: books(i),
            };
            GuardClient::new(&e, &guard).check(&Trade {
                sold: side(sold, a, amount),
                bought: side(bought, b, paid),
                exact_out: false,
                fee: FEE,
            });
        }
        paid
    }

    pub fn books(e: Env, i: u32) -> i128 {
        e.storage().instance().get(&Key::Books(i)).unwrap_or(200 * ONE)
    }
}

#[test]
fn the_august_mistake_is_stopped() {
    let s = setup();
    let e = &s.e;
    let tokens = soroban_sdk::vec![e, Address::generate(e), Address::generate(e)];
    let guard = Some(s.guard.address.clone());

    // Without the guard, 60 go in, some come out, and the books forget the 60.
    let alone = PoolClient::new(e, &e.register(Pool, ()));
    let paid = alone.swap(&None, &tokens, &0, &0, &(60 * ONE), &false);
    assert_eq!(alone.books(&0), 200 * ONE - paid);

    let guarded = PoolClient::new(e, &e.register(Pool, ()));
    assert!(guarded.try_swap(&guard, &tokens, &0, &0, &(60 * ONE), &false).is_err());
    assert_eq!(guarded.books(&0), 200 * ONE, "nothing is left behind");

    // Ordinary trades go through, and so does the odd one when the pool gets it right.
    let paid = guarded.swap(&guard, &tokens, &0, &1, &(5 * ONE), &false);
    assert_eq!((guarded.books(&0), guarded.books(&1)), (205 * ONE, 200 * ONE - paid));
    guarded.swap(&guard, &tokens, &0, &0, &(60 * ONE), &true);
}
