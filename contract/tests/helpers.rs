//! Checks Ethereum's built in helper contracts against answers recorded from a real Ethereum node
//! (tools/ask-helpers.mjs). Output, success and gas must all be the same.
use serde_json::Value;
use soroban_sdk::{testutils::EnvTestConfig, Env};
use verbatim::machine::{Block, Machine, Rules, Transaction};
use verbatim::word::Word;
use verbatim::world::World;

fn hex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap().trim_start_matches("0x");
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

#[test]
fn helpers_answer_like_ethereum() {
    let all: Value = serde_json::from_str(include_str!("helpers.json")).unwrap();
    let mut wrong = Vec::new();
    for (i, case) in all.as_array().unwrap().iter().enumerate() {
        let e = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        e.cost_estimate().budget().reset_unlimited();
        let block = Block {
            rules: Rules::Osaka,
            chain_id: 1,
            number: 1,
            timestamp: 1,
            coinbase: [0; 20],
            gas_limit: 30_000_000,
            base_fee: Word::ZERO,
            blob_base_fee: Word::ONE,
            random: Word::ZERO,
        };
        let mut m = Machine::new(&e, World::new(&e, false), block);
        let transaction = Transaction {
            from: [0x11; 20],
            to: Some(hex(&case["to"]).try_into().unwrap()),
            nonce: 0,
            value: Word::ZERO,
            data: hex(&case["input"]),
            gas_limit: 3_000_000,
            max_fee: Word::ZERO,
            priority_fee: Word::ZERO,
            access_list: Vec::new(),
        };
        let run = std::panic::AssertUnwindSafe(|| m.transact(transaction).unwrap());
        let same = match std::panic::catch_unwind(run) {
            Ok(r) => {
                r.ok == case["ok"].as_bool().unwrap() && r.output == hex(&case["output"]) && r.gas_used == case["gas"].as_u64().unwrap()
            }
            Err(_) => false,
        };
        if !same {
            wrong.push(format!("{i} to {}", case["to"]));
        }
    }
    assert!(wrong.is_empty(), "{} wrong: {}", wrong.len(), wrong.join(", "));
}

#[test]
fn square_roots_agree_with_eulers_rule() {
    let primes = [
        Word([0xfffffffefffffc2f, u64::MAX, u64::MAX, u64::MAX]),
        Word([0x3c208c16d87cfd47, 0x97816a916871ca8d, 0xb85045b68181585d, 0x30644e72e131a029]),
        Word::new(1_000_000_007),
    ];
    let mut x = Word::new(0x9e3779b97f4a7c15);
    let mut squares = 0;
    for i in 0..600 {
        let prime = primes[i % 3];
        x = x.mul(x).add(Word([i as u64, 7, 11, 13]));
        let a = x.div_rem(prime).1;
        let half = prime.shr(1);
        let mut power = Word::ONE;
        for bit in (0..half.bits()).rev() {
            power = power.mul_mod(power, prime);
            if half.shr(bit).0[0] & 1 == 1 {
                power = power.mul_mod(a, prime);
            }
        }
        assert_eq!(a.is_square(prime), power == Word::ONE, "{a:?} modulo {prime:?}");
        squares += a.is_square(prime) as u32;
    }
    assert!((200..400).contains(&squares));
}
