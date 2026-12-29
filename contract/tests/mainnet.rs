//! Replays real Ethereum transactions inside the compiled contract, with Stellar's own cost meter
//! running, and compares events, success and gas with what Ethereum recorded.
//!
//! Set CASES to a folder made by tools/collect.mjs to try other transactions.
use serde_json::Value;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    Address, Bytes, BytesN, Env, Vec as List,
};
use verbatim::tx::encode_logs;
use verbatim::word::Word;
use verbatim::world::Log;

mod contract {
    soroban_sdk::contractimport!(file = "target/wasm32v1-none/release/verbatim.wasm");
}

fn hex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap().trim_start_matches("0x");
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

fn fixed<const N: usize>(e: &Env, v: &Value) -> BytesN<N> {
    BytesN::from_array(e, &hex(v).try_into().unwrap())
}

fn logs_hash(e: &Env, logs: &Value) -> BytesN<32> {
    let logs: Vec<Log> = logs
        .as_array()
        .unwrap()
        .iter()
        .map(|l| Log {
            address: hex(&l["address"]).try_into().unwrap(),
            topics: l["topics"].as_array().unwrap().iter().map(|t| Word::from_slice(&hex(t))).collect(),
            data: hex(&l["data"]),
        })
        .collect();
    e.crypto().keccak256(&Bytes::from_slice(e, &encode_logs(&logs))).to_bytes()
}

fn setup(
    e: &Env,
    c: &Value,
) -> (
    contract::PastBlock,
    Bytes,
    List<contract::PastAccount>,
    List<contract::PastSlot>,
    Vec<Bytes>,
) {
    let b = &c["block"];
    let n = |k: &str| b[k].as_u64().unwrap();
    let block = contract::PastBlock {
        base_fee: fixed(e, &b["base_fee"]),
        blob_base_fee: fixed(e, &b["blob_base_fee"]),
        chain_id: n("chain_id"),
        coinbase: fixed(e, &b["coinbase"]),
        gas_limit: n("gas_limit"),
        number: n("number"),
        random: fixed(e, &b["random"]),
        rules: n("rules") as u32,
        timestamp: n("timestamp"),
    };
    let (mut accounts, mut slots, mut codes) = (List::new(e), List::new(e), Vec::new());
    for a in c["accounts"].as_array().unwrap() {
        let code = Bytes::from_slice(e, &hex(&a["code"]));
        let hash = if code.is_empty() {
            BytesN::from_array(e, &[0; 32])
        } else {
            e.crypto().keccak256(&code).to_bytes()
        };
        accounts.push_back(contract::PastAccount(
            fixed(e, &a["address"]),
            fixed(e, &a["balance"]),
            a["nonce"].as_u64().unwrap(),
            hash,
        ));
        if !code.is_empty() {
            codes.push(code);
        }
    }
    for s in c["slots"].as_array().unwrap() {
        slots.push_back(contract::PastSlot(fixed(e, &s[0]), fixed(e, &s[1]), fixed(e, &s[2])));
    }
    (block, Bytes::from_slice(e, &hex(&c["raw"])), accounts, slots, codes)
}

fn same(e: &Env, r: &contract::Receipt, want: &Value) -> bool {
    !want["logs"].is_null()
        && r.ok == want["ok"].as_bool().unwrap()
        && r.gas_used == want["gasUsed"].as_u64().unwrap()
        && r.logs_hash == logs_hash(e, &want["logs"])
}

#[test]
fn replays_real_transactions() {
    let folder = std::env::var("CASES").unwrap_or("tests/mainnet".into());
    let files: Vec<_> = std::fs::read_dir(&folder)
        .unwrap()
        .flatten()
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let lines = std::sync::Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get()).min(6) {
            scope.spawn(|| {
                while let Some(path) = files.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                    let c: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
                    let e = Env::new_with_config(EnvTestConfig {
                        capture_snapshot_at_drop: false,
                    });
                    e.cost_estimate().disable_resource_limits();
                    e.cost_estimate().budget().reset_unlimited();
                    let id: Address = e.register(contract::WASM, (Address::generate(&e),));
                    let client = contract::Client::new(&e, &id);
                    let (block, raw, accounts, slots, codes) = setup(&e, &c);
                    for code in codes {
                        client.put_code(&code);
                    }
                    let mut budget = e.cost_estimate().budget();
                    budget.reset_unlimited();
                    let r = client.try_replay(&block, &raw, &accounts, &slots);
                    let cpu = budget.cpu_instruction_cost();
                    let memory = budget.memory_bytes_cost();
                    if std::env::var("BREAKDOWN").is_ok() {
                        budget.print();
                    }
                    let tag = match &r {
                        Ok(Ok(r)) if same(&e, &r.receipt, &c["expected"]) => "SAME",
                        Ok(Ok(r)) if same(&e, &r.receipt, &c["control"]) => "BLOCK",
                        _ => "DIFF",
                    };
                    let note = match (&r, tag) {
                        (Ok(Ok(r)), "DIFF") => format!(
                            "ok {} gas {} logs {} missing {}, history {} {} {}, control {} {} {}",
                            r.receipt.ok,
                            r.receipt.gas_used,
                            r.receipt.log_count,
                            r.missing.len(),
                            c["expected"]["ok"],
                            c["expected"]["gasUsed"],
                            c["expected"]["logs"].as_array().unwrap().len(),
                            c["control"]["ok"],
                            c["control"]["gasUsed"],
                            c["control"]["problem"],
                        ),
                        (Err(x), _) => format!("{x:?}"),
                        _ => String::new(),
                    };
                    let gas = c["expected"]["gasUsed"].as_u64().unwrap();
                    lines.lock().unwrap().push(format!(
                        "{tag} {} gas {gas} cpu {:.1}M memory {:.1}MB {note}",
                        c["hash"].as_str().unwrap(),
                        cpu as f64 / 1e6,
                        memory as f64 / 1e6,
                    ));
                }
            });
        }
    });
    let mut lines = lines.into_inner().unwrap();
    lines.sort();
    println!("{}", lines.join("\n"));
    let count = |t: &str| lines.iter().filter(|l| l.starts_with(t)).count();
    println!(
        "{} transactions: {} same as Ethereum, {} same as Ethereum's software from the block's start, {} different",
        lines.len(),
        count("SAME"),
        count("BLOCK"),
        count("DIFF")
    );
    assert!(!lines.is_empty());
    assert_eq!(count("DIFF"), 0);
}
