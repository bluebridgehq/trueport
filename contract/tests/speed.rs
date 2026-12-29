//! Prints what each kind of instruction costs on Stellar, in the compiled contract.
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    Address, Bytes, BytesN, Env,
};

mod contract {
    soroban_sdk::contractimport!(file = "target/wasm32v1-none/release/verbatim.wasm");
}

fn cost(code: &[u8]) -> f64 {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.cost_estimate().disable_resource_limits();
    let client = contract::Client::new(&e, &e.register(contract::WASM, (Address::generate(&e),)));
    let mut budget = e.cost_estimate().budget();
    let data = Bytes::from_slice(&e, code);
    budget.reset_unlimited();
    let r = client.view(&BytesN::from_array(&e, &[1; 20]), &None, &BytesN::from_array(&e, &[0; 32]), &data);
    assert!(r.ok, "{code:x?}");
    budget.cpu_instruction_cost() as f64
}

#[test]
fn instruction_costs() {
    let word = |b: u8| [vec![0x7f], vec![b; 32]].concat();
    // Name, instructions run once, then the ones repeated.
    let rows: Vec<(&str, Vec<u8>, Vec<u8>)> = vec![
        ("JUMPDEST", vec![], vec![0x5b]),
        ("PUSH1 POP", vec![], vec![0x60, 1, 0x50]),
        ("PUSH32 POP", vec![], [word(7), vec![0x50]].concat()),
        ("DUP1 POP", vec![0x60, 1], vec![0x80, 0x50]),
        ("SWAP1", vec![0x60, 1, 0x60, 2], vec![0x90]),
        ("DUP1 ADD", vec![0x60, 1], vec![0x80, 0x01]),
        ("DUP1 AND", vec![0x60, 1], vec![0x80, 0x16]),
        ("ISZERO", vec![0x60, 1], vec![0x15]),
        ("DUP1 MUL", word(7), vec![0x80, 0x02]),
        ("PUSH32 DUP2 DIV POP", word(0xf7), [word(3), vec![0x81, 0x04, 0x50]].concat()),
        ("DUP1 PUSH1 SHR POP", word(7), vec![0x80, 0x60, 9, 0x1c, 0x50]),
        ("PUSH0 MLOAD POP", vec![], vec![0x5f, 0x51, 0x50]),
        ("DUP1 PUSH0 MSTORE", vec![0x60, 1], vec![0x80, 0x5f, 0x52]),
        ("PUSH1 PUSH0 KECCAK256 POP", vec![], vec![0x60, 64, 0x5f, 0x20, 0x50]),
        ("PUSH0 SLOAD POP", vec![], vec![0x5f, 0x54, 0x50]),
        ("GAS POP", vec![], vec![0x5a, 0x50]),
        ("CALLER POP", vec![], vec![0x33, 0x50]),
        ("PUSH1 PC ADD JUMP JUMPDEST", vec![], vec![0x60, 3, 0x58, 0x01, 0x56, 0x5b]),
    ];
    for (name, before, body) in rows {
        let run = |n: usize| {
            let mut code = before.clone();
            for _ in 0..n {
                code.extend_from_slice(&body);
            }
            cost(&code)
        };
        println!("{name:28} {:7.0}", (run(200) - run(100)) / 100.0);
    }
    println!("{:28} {:7.0}", "nothing at all", cost(&[]));
    println!("{:28} {:7.0}", "loading 1000 bytes of code", cost(&[0; 1000]) - cost(&[]));
}
