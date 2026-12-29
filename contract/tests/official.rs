//! Grades the interpreter with the Ethereum project's own tests (github.com/ethereum/tests).
//! A case passes only if the final state root and the hash of all events are both exactly right.
mod common;

use serde_json::Value;
use soroban_sdk::{testutils::EnvTestConfig, Env};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use verbatim::machine::{Block, Machine, Rules, Transaction};
use verbatim::tx::encode_logs;
use verbatim::word::Word;
use verbatim::world::{keccak, Code, World};

fn hex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap().trim_start_matches("0x");
    let s = if s.len() % 2 == 1 { format!("0{s}") } else { s.to_string() };
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

fn word(v: &Value) -> Word {
    if v.is_null() {
        Word::ZERO
    } else {
        Word::from_slice(&hex(v))
    }
}

fn small(v: &Value) -> u64 {
    word(v).small().unwrap()
}

fn grade(test: &Value, post: &Value) -> Result<(), String> {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.cost_estimate().budget().reset_unlimited();
    let mut world = World::new(&e, false);
    for (address, a) in test["pre"].as_object().unwrap() {
        let address = word(&Value::from(address.as_str())).to_address();
        let code = hex(&a["code"]);
        let hash = if code.is_empty() { [0; 32] } else { keccak(&e, &code) };
        let i = world.add_account(address, word(&a["balance"]), small(&a["nonce"]), hash, Some(Code::new(code)));
        for (k, v) in a["storage"].as_object().unwrap() {
            world.add_slot(i, word(&Value::from(k.as_str())), word(v));
        }
    }
    let env = &test["env"];
    let block = Block {
        rules: Rules::Cancun,
        chain_id: 1,
        number: small(&env["currentNumber"]),
        timestamp: small(&env["currentTimestamp"]),
        coinbase: word(&env["currentCoinbase"]).to_address(),
        gas_limit: small(&env["currentGasLimit"]),
        base_fee: word(&env["currentBaseFee"]),
        blob_base_fee: Word::ONE,
        random: word(&env["currentRandom"]),
    };
    let (t, at) = (&test["transaction"], &post["indexes"]);
    let pick = |name: &str, i: &str| &t[name][at[i].as_u64().unwrap() as usize];
    let legacy = !t["gasPrice"].is_null();
    let to = hex(&t["to"]);
    let transaction = Transaction {
        from: word(&t["sender"]).to_address(),
        to: if to.is_empty() { None } else { Some(to.try_into().unwrap()) },
        nonce: small(&t["nonce"]),
        value: word(pick("value", "value")),
        data: hex(pick("data", "data")),
        gas_limit: small(pick("gasLimit", "gas")),
        max_fee: word(&t[if legacy { "gasPrice" } else { "maxFeePerGas" }]),
        priority_fee: word(&t[if legacy { "gasPrice" } else { "maxPriorityFeePerGas" }]),
        access_list: Vec::new(),
    };
    let mut m = Machine::new(&e, world, block);
    let r = m.transact(transaction).map_err(|x| format!("refused: {x:?}"))?;
    if keccak(&e, &encode_logs(&m.world.logs))[..] != hex(&post["logs"])[..] {
        return Err(format!("different events, ok {} gas {}", r.ok, r.gas_used));
    }
    if common::state_root(&e, &m.world)[..] != hex(&post["hash"])[..] {
        return Err(format!("different state, ok {} gas {}", r.ok, r.gas_used));
    }
    Ok(())
}

#[test]
fn matches_ethereum() {
    let mut cases = Vec::new();
    for folder in std::fs::read_dir("tests/official").unwrap().flatten().filter(|f| f.path().is_dir()) {
        for file in std::fs::read_dir(folder.path()).unwrap().flatten() {
            let all: Value = serde_json::from_slice(&std::fs::read(file.path()).unwrap()).unwrap();
            for (_, test) in all.as_object().unwrap() {
                let test = std::sync::Arc::new(test.clone());
                for (i, post) in test["post"]["Cancun"].as_array().unwrap().iter().enumerate() {
                    cases.push((format!("{} {i}", file.file_name().to_string_lossy()), test.clone(), post.clone()));
                }
            }
        }
    }
    let (next, wrong) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    std::thread::scope(|s| {
        for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get()).min(8) {
            let work = || {
                while let Some((name, test, post)) = cases.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let r = std::panic::catch_unwind(|| grade(test, post)).unwrap_or(Err("crashed".into()));
                    if let Err(why) = r {
                        wrong.lock().unwrap().push(format!("{name}: {why}"));
                    }
                }
            };
            std::thread::Builder::new().stack_size(256 << 20).spawn_scoped(s, work).unwrap();
        }
    });
    let wrong = wrong.into_inner().unwrap();
    println!("{} of {} official cases match", cases.len() - wrong.len(), cases.len());
    assert!(cases.len() >= 628, "only {} cases found", cases.len());
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
