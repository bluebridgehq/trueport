//! Transactions signed by an Ethereum wallet (tools/sign-cases.mjs), then attempts to forge or alter them.
use serde_json::Value;
use soroban_sdk::testutils::{Address as _, EnvTestConfig};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{Address, Bytes, BytesN, Env};
use verbatim::tx;
use verbatim::word::Word;
use verbatim::{Error, Evm, EvmClient, Receipt};

const XLM: i128 = 10_000_000;
const ONE_ETHER: Word = Word([1_000_000_000_000_000_000, 0, 0, 0]);
const DELIVERER: [u8; 20] = [0xdd; 20];

struct Setup {
    e: Env,
    evm: EvmClient<'static>,
    cases: Value,
    signer: [u8; 20],
    friend: [u8; 20],
}

/// The signer of the test transactions holds 5 XLM.
fn setup() -> Setup {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    let cases: Value = serde_json::from_str(include_str!("signed.json")).unwrap();
    let xlm = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let user = Address::generate(&e);
    StellarAssetClient::new(&e, &xlm).mint(&user, &(1000 * XLM));
    let evm = EvmClient::new(&e, &e.register(Evm, (xlm.clone(),)));
    let s = Setup {
        evm,
        signer: address(&cases["signer"]),
        friend: address(&cases["friend"]),
        cases,
        e,
    };
    s.evm.deposit(&user, &xlm, &BytesN::from_array(&s.e, &s.signer), &(5 * XLM));
    s
}

fn hex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap().trim_start_matches("0x");
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

fn address(v: &Value) -> [u8; 20] {
    hex(v).try_into().unwrap()
}

impl Setup {
    /// None when Stellar itself stopped the transaction, because the signature fits no key at all.
    fn execute(&self, raw: &[u8]) -> Option<Result<Receipt, Error>> {
        let raw = Bytes::from_slice(&self.e, raw);
        match self.evm.try_execute(&raw, &BytesN::from_array(&self.e, &DELIVERER)) {
            Ok(r) => Some(Ok(r.unwrap())),
            Err(e) => e.ok().map(Err),
        }
    }

    fn account(&self, who: &[u8; 20]) -> (Word, u64) {
        let a = self.evm.account(&BytesN::from_array(&self.e, who));
        (Word::from_bytes(&a.0.to_array()), a.1)
    }

    fn untouched(&self) -> bool {
        self.account(&self.signer) == (Word::new(5).mul(ONE_ETHER), 0)
    }

    fn honest(&self) -> Vec<(&String, Vec<u8>)> {
        self.cases["honest"].as_object().unwrap().iter().map(|(k, v)| (k, hex(v))).collect()
    }
}

#[test]
fn every_kind_of_signature_is_accepted_once() {
    for kind in ["legacy", "access_list", "fee_market"] {
        let s = setup();
        let raw = hex(&s.cases["honest"][kind]);
        let r = s.execute(&raw).unwrap().unwrap();
        assert!(r.ok && r.from.to_array() == s.signer, "{kind}");
        assert_eq!(s.account(&s.signer), (Word::new(4).mul(ONE_ETHER), 1));
        assert_eq!(s.account(&s.friend).0, ONE_ETHER);
        // The same signature cannot be used again.
        assert_eq!(s.execute(&raw), Some(Err(Error::WrongNonce)));
        assert_eq!(s.account(&s.friend).0, ONE_ETHER);
    }
}

#[test]
fn changing_any_single_bit_never_moves_the_signers_money() {
    let s = setup();
    for (kind, raw) in s.honest() {
        for bit in 0..raw.len() * 8 {
            let mut changed = raw.clone();
            changed[bit / 8] ^= 1 << (bit % 8);
            let r = s.execute(&changed);
            if let Some(Ok(r)) = r {
                assert_ne!(r.from.to_array(), s.signer, "{kind}, bit {bit}");
            }
            assert!(s.untouched(), "{kind}, bit {bit}");
        }
    }
}

#[test]
fn cut_or_extended_transactions_are_unreadable() {
    let s = setup();
    for (kind, raw) in s.honest() {
        for end in 0..raw.len() {
            assert_eq!(s.execute(&raw[..end]), Some(Err(Error::Unreadable)), "{kind}, {end} bytes");
        }
        assert_eq!(s.execute(&[&raw[..], &[0]].concat()), Some(Err(Error::Unreadable)), "{kind}");
    }
    assert!(s.untouched());
}

#[test]
fn the_second_signature_that_fits_the_same_key_is_refused() {
    let s = setup();
    for (kind, raw) in s.cases["twins"].as_object().unwrap() {
        assert!(!matches!(s.execute(&hex(raw)), Some(Ok(_))), "{kind}");
    }
    assert!(s.untouched());
}

#[test]
fn a_signature_for_another_network_is_refused() {
    let s = setup();
    for case in ["other_network", "no_network"] {
        assert_eq!(s.execute(&hex(&s.cases[case])), Some(Err(Error::WrongNetwork)), "{case}");
    }
    assert!(s.untouched());
}

#[test]
fn empty_and_impossible_signatures_are_refused() {
    let s = setup();
    let raw = hex(&s.cases["honest"]["legacy"]);
    let n = raw.len();
    for (r, sig) in [(0, 0), (0, 1), (1, 0), (0xff, 0xff)] {
        let mut forged = raw.clone();
        // Leading zeros are not allowed, so an all zero number is written as an empty one.
        forged[n - 65..n - 33].fill(r);
        forged[n - 32..].fill(sig);
        assert!(!matches!(s.execute(&forged), Some(Ok(_))), "{r} and {sig}");
    }
    assert!(s.untouched());
}

#[test]
fn a_tip_goes_to_whoever_the_deliverer_names() {
    let s = setup();
    let r = s.execute(&hex(&s.cases["tip"])).unwrap().unwrap();
    let tip = Word::new(r.gas_used * 1_000_000_000);
    assert_eq!(s.account(&DELIVERER).0, tip);
    assert_eq!(s.account(&s.signer).0.add(tip), Word::new(4).mul(ONE_ETHER));
}

#[test]
fn the_swap_on_the_web_page_cannot_be_raised_to_99_xlm() {
    let s = setup();
    let who = |raw: &Value| tx::parse(&hex(raw)).unwrap().signer(&s.e);
    let swap = &s.cases["swap"];
    let real = tx::parse(&hex(&swap["raw"])).unwrap();
    let changed = tx::parse(&hex(&swap["changed"])).unwrap();
    assert_eq!(
        (real.value, changed.value),
        (Word::new(10).mul(ONE_ETHER), Word::new(99).mul(ONE_ETHER))
    );
    assert_eq!(who(&swap["raw"]), address(&swap["signer"]));
    // The signature now points to an address nobody has the key to, and it is empty.
    assert_eq!(who(&swap["changed"]), address(&swap["changed_signer"]));
    assert_ne!(address(&swap["signer"]), address(&swap["changed_signer"]));
    assert_eq!(s.execute(&hex(&swap["changed"])), Some(Err(Error::NotEnoughBalance)));
}
