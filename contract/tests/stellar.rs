//! Real Stellar money inside Ethereum contracts: ordinary use, then attempts to steal it.
use soroban_sdk::testutils::{Address as _, EnvTestConfig};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Bytes, BytesN, Env, Symbol};
use verbatim::stellar::{Asset, PriceData, GATEWAY};
use verbatim::word::Word;
use verbatim::{Error, Evm, EvmClient, Receipt};

const CALL: u8 = 0xf1;
const CALL_CODE: u8 = 0xf2;
const DELEGATE_CALL: u8 = 0xf4;
const STATIC_CALL: u8 = 0xfa;
const XLM: u64 = 10_000_000;
const ONE_ETHER: Word = Word([1_000_000_000_000_000_000, 0, 0, 0]);

type EthAddress = [u8; 20];

struct Setup {
    e: Env,
    evm: EvmClient<'static>,
    xlm: Address,
    usdc: Address,
    user: Address,
    /// The user's Ethereum address.
    me: EthAddress,
}

/// A user with 1,000 XLM and 1,000 USDC in their Stellar account.
fn setup() -> Setup {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    let user = Address::generate(&e);
    let asset = || {
        let a = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
        StellarAssetClient::new(&e, &a).mint(&user, &(1000 * XLM as i128));
        a
    };
    let (xlm, usdc) = (asset(), asset());
    let evm = EvmClient::new(&e, &e.register(Evm, (xlm.clone(),)));
    let me = evm.address_of(&user).to_array();
    Setup {
        evm,
        xlm,
        usdc,
        me,
        user,
        e,
    }
}

impl Setup {
    fn call(&self, who: &Address, to: &EthAddress, value: Word, data: &[u8]) -> Receipt {
        let to = Some(BytesN::from_array(&self.e, to));
        self.evm.call(
            who,
            &to,
            &BytesN::from_array(&self.e, &value.to_bytes()),
            &Bytes::from_slice(&self.e, data),
        )
    }

    fn deposit(&self, token: &Address, to: &EthAddress, amount: u64) {
        self.evm
            .deposit(&self.user, token, &BytesN::from_array(&self.e, to), &(amount as i128));
    }

    fn balance(&self, who: &EthAddress) -> Word {
        Word::from_bytes(&self.evm.account(&BytesN::from_array(&self.e, who)).0.to_array())
    }

    /// Reads one number from a contract.
    fn read(&self, from: &EthAddress, data: &[u8]) -> Word {
        let r = self.call(&self.user, from, Word::ZERO, data);
        assert!(r.ok);
        Word::from_slice(&bytes(&r.output)[..32])
    }

    fn token_balance(&self, token: &EthAddress, who: &EthAddress) -> Word {
        self.read(token, &abi(0x70a08231, &[address(who)]))
    }

    fn held(&self, token: &Address) -> i128 {
        TokenClient::new(&self.e, token).balance(&self.evm.address)
    }

    /// Creates a contract that passes on whatever it is sent, using the given kind of call.
    /// The first 32 bytes say where to. It answers 1 if the call worked, or undoes everything if told to.
    fn relay(&self, kind: u8, then_fail: bool) -> EthAddress {
        self.relay_after(&[], kind, then_fail)
    }

    /// The same, but it runs some instructions of its own first.
    fn relay_after(&self, first: &[u8], kind: u8, then_fail: bool) -> EthAddress {
        let mut code = first.to_vec();
        code.extend_from_slice(&[0x60, 32, 0x36, 0x03, 0x80, 0x60, 32, 0x5f, 0x37, 0x5f, 0x5f, 0x82, 0x5f]);
        if kind == CALL || kind == CALL_CODE {
            code.push(0x34);
        }
        code.extend_from_slice(&[0x5f, 0x35, 0x5a, kind]);
        code.extend_from_slice(if then_fail {
            &[0x5f, 0x5f, 0xfd]
        } else {
            &[0x5f, 0x52, 0x60, 32, 0x5f, 0xf3]
        });
        self.create(&code).expect("the relay is created")
    }

    fn create(&self, code: &[u8]) -> Option<EthAddress> {
        let mut init = vec![
            0x61,
            (code.len() >> 8) as u8,
            code.len() as u8,
            0x80,
            0x60,
            10,
            0x5f,
            0x39,
            0x5f,
            0xf3,
        ];
        init.extend_from_slice(code);
        let nothing = BytesN::from_array(&self.e, &[0; 32]);
        let r = self.evm.call(&self.user, &None, &nothing, &Bytes::from_slice(&self.e, &init));
        assert_eq!(r.ok, r.created.is_some());
        r.created.map(|a| a.to_array())
    }

    /// The address of the contract this user makes some transactions from now.
    fn next_contract(&self, ahead: u8) -> EthAddress {
        let nonce = self.evm.account(&BytesN::from_array(&self.e, &self.me)).1 as u8 + ahead - 1;
        let mut b = vec![0xd6, 0x94];
        b.extend_from_slice(&self.me);
        b.push(if nonce == 0 { 0x80 } else { nonce });
        let hash = self.e.crypto().keccak256(&Bytes::from_slice(&self.e, &b)).to_array();
        Word::from_bytes(&hash).to_address()
    }

    fn through(&self, relay: &EthAddress, to: &EthAddress, value: Word, data: &[u8]) -> Receipt {
        self.call(&self.user, relay, value, &[&address(to).to_bytes()[..], data].concat())
    }
}

fn bytes(b: &Bytes) -> Vec<u8> {
    b.iter().collect()
}

fn address(a: &EthAddress) -> Word {
    Word::from_address(a)
}

fn abi(function: u32, words: &[Word]) -> Vec<u8> {
    let mut out = function.to_be_bytes().to_vec();
    words.iter().for_each(|w| out.extend_from_slice(&w.to_bytes()));
    out
}

fn stellar_text(who: &Address) -> Vec<u8> {
    let mut s = vec![0; 56];
    who.to_string().copy_into_slice(&mut s);
    s.resize(64, 0);
    s
}

fn withdraw_token(to: &Address, amount: u64) -> Vec<u8> {
    [
        abi(0x30b39a62, &[Word::new(64), Word::new(amount), Word::new(56)]),
        stellar_text(to),
    ]
    .concat()
}

fn withdraw_xlm(to: &Address) -> Vec<u8> {
    [abi(0x31fb67c2, &[Word::new(32), Word::new(56)]), stellar_text(to)].concat()
}

fn transfer(to: &EthAddress, amount: u64) -> Vec<u8> {
    abi(0xa9059cbb, &[address(to), Word::new(amount)])
}

fn worked(r: &Receipt) -> bool {
    r.ok && Word::from_slice(&bytes(&r.output)[..32]) == Word::ONE
}

fn reason(r: &Receipt) -> String {
    assert!(!r.ok);
    let b = bytes(&r.output);
    let len = Word::from_slice(&b[36..68]).0[0] as usize;
    String::from_utf8(b[68..68 + len].to_vec()).unwrap()
}

#[test]
fn xlm_is_the_networks_own_coin() {
    let s = setup();
    let friend = [7; 20];
    s.deposit(&s.xlm, &s.me, 5 * XLM);
    assert_eq!(s.balance(&s.me), Word::new(5).mul(ONE_ETHER));
    assert!(s.call(&s.user, &friend, Word::new(2).mul(ONE_ETHER), &[]).ok);
    assert_eq!(s.balance(&friend), Word::new(2).mul(ONE_ETHER));

    let shop = Address::generate(&s.e);
    let r = s.call(&s.user, &GATEWAY, ONE_ETHER, &withdraw_xlm(&shop));
    assert!(r.ok);
    assert_eq!(TokenClient::new(&s.e, &s.xlm).balance(&shop), XLM as i128);
    assert_eq!(s.balance(&s.me), Word::new(2).mul(ONE_ETHER));
    assert_eq!(s.held(&s.xlm), 4 * XLM as i128);

    // Less than Stellar's smallest unit cannot be paid out, and more than the balance cannot be sent.
    assert_eq!(
        reason(&s.call(&s.user, &GATEWAY, ONE_ETHER.add(Word::ONE), &withdraw_xlm(&shop))),
        "Send a whole number of stroops"
    );
    let too_much = BytesN::from_array(&s.e, &Word::new(3).mul(ONE_ETHER).to_bytes());
    let gateway = Some(BytesN::from_array(&s.e, &GATEWAY));
    let r = s
        .evm
        .try_call(&s.user, &gateway, &too_much, &Bytes::from_slice(&s.e, &withdraw_xlm(&shop)));
    assert_eq!(r, Err(Ok(Error::NotEnoughBalance)));
    assert_eq!(s.held(&s.xlm), 4 * XLM as i128);
    assert_eq!(s.balance(&GATEWAY), Word::ZERO);
}

#[test]
fn a_stellar_token_works_like_any_erc20() {
    let s = setup();
    let (friend, shop) = (Address::generate(&s.e), Address::generate(&s.e));
    let theirs = s.evm.address_of(&friend).to_array();
    let token = s.evm.link_token(&s.usdc).to_array();
    s.deposit(&s.usdc, &s.me, 100);

    assert_eq!(s.read(&token, &abi(0x313ce567, &[])), Word::new(7));
    assert_eq!(s.read(&token, &abi(0x18160ddd, &[])), Word::new(100));
    let symbol = bytes(&s.call(&s.user, &token, Word::ZERO, &abi(0x95d89b41, &[])).output);
    let mut want = vec![0; TokenClient::new(&s.e, &s.usdc).symbol().len() as usize];
    TokenClient::new(&s.e, &s.usdc).symbol().copy_into_slice(&mut want);
    assert_eq!(&symbol[64..64 + want.len()], &want[..]);

    let r = s.call(&s.user, &token, Word::ZERO, &transfer(&theirs, 30));
    assert!(worked(&r) && r.log_count == 1);
    assert_eq!(
        (s.token_balance(&token, &s.me), s.token_balance(&token, &theirs)),
        (Word::new(70), Word::new(30))
    );
    assert_eq!(
        reason(&s.call(&s.user, &token, Word::ZERO, &transfer(&theirs, 71))),
        "Not enough balance"
    );
    assert!(worked(&s.call(&s.user, &token, Word::ZERO, &transfer(&s.me, 70))));
    assert_eq!(s.token_balance(&token, &s.me), Word::new(70));

    // The friend may move 20 of ours, and not one more.
    let take = |n| abi(0x23b872dd, &[address(&s.me), address(&theirs), Word::new(n)]);
    assert_eq!(
        reason(&s.call(&friend, &token, Word::ZERO, &take(1))),
        "Not allowed to move that much"
    );
    assert!(worked(&s.call(
        &s.user,
        &token,
        Word::ZERO,
        &abi(0x095ea7b3, &[address(&theirs), Word::new(20)])
    )));
    assert!(worked(&s.call(&friend, &token, Word::ZERO, &take(15))));
    assert_eq!(s.read(&token, &abi(0xdd62ed3e, &[address(&s.me), address(&theirs)])), Word::new(5));
    assert!(!s.call(&friend, &token, Word::ZERO, &take(6)).ok);
    assert_eq!(s.token_balance(&token, &theirs), Word::new(45));

    assert!(s.call(&friend, &token, Word::ZERO, &withdraw_token(&shop, 45)).ok);
    assert_eq!(TokenClient::new(&s.e, &s.usdc).balance(&shop), 45);
    assert_eq!(s.read(&token, &abi(0x18160ddd, &[])), Word::new(55));
    assert_eq!(s.held(&s.usdc), 55);
    assert!(!s.call(&friend, &token, Word::ZERO, &withdraw_token(&shop, 1)).ok);
}

#[test]
fn addresses_come_from_the_token_and_never_change() {
    let s = setup();
    let a = s.evm.link_token(&s.usdc);
    s.deposit(&s.usdc, &s.me, 9);
    assert_eq!(s.evm.link_token(&s.usdc), a);
    assert_eq!(s.token_balance(&a.to_array(), &s.me), Word::new(9));
    assert_ne!(s.evm.link_token(&s.xlm), a);
}

#[test]
fn a_payout_from_a_failed_call_is_never_paid() {
    let s = setup();
    let thief = Address::generate(&s.e);
    let token = s.evm.link_token(&s.usdc).to_array();
    let (good, fails) = (s.relay(CALL, false), s.relay(CALL, true));
    s.deposit(&s.usdc, &good, 50);
    s.deposit(&s.usdc, &fails, 50);
    s.deposit(&s.xlm, &s.me, 5 * XLM);
    let paid = |token: &Address| TokenClient::new(&s.e, token).balance(&thief);

    // The whole transaction fails.
    assert!(!s.through(&fails, &token, Word::ZERO, &withdraw_token(&thief, 50)).ok);
    // Only the inner call fails, and the outer one carries on.
    let inner = [&address(&token).to_bytes()[..], &withdraw_token(&thief, 50)].concat();
    let r = s.through(&good, &fails, Word::ZERO, &inner);
    assert!(r.ok && !worked(&r));
    let inner = [&address(&GATEWAY).to_bytes()[..], &withdraw_xlm(&thief)].concat();
    let r = s.through(&good, &fails, ONE_ETHER, &inner);
    assert!(r.ok && !worked(&r));
    assert_eq!((paid(&s.usdc), paid(&s.xlm)), (0, 0));
    assert_eq!(s.token_balance(&token, &fails), Word::new(50));

    // The same call from a contract that does not fail is paid once.
    assert!(worked(&s.through(&good, &token, Word::ZERO, &withdraw_token(&thief, 50))));
    assert_eq!(paid(&s.usdc), 50);
    assert_eq!(s.held(&s.usdc), 50);
}

#[test]
fn borrowing_a_tokens_code_gives_no_power() {
    let s = setup();
    let thief = Address::generate(&s.e);
    let token = s.evm.link_token(&s.usdc).to_array();
    s.deposit(&s.usdc, &s.me, 50);
    s.deposit(&s.xlm, &s.me, 10 * XLM);
    for kind in [DELEGATE_CALL, CALL_CODE] {
        let relay = s.relay(kind, false);
        for (to, data) in [
            (token, transfer(&relay, 50)),
            (token, withdraw_token(&thief, 50)),
            (GATEWAY, withdraw_xlm(&thief)),
        ] {
            let r = s.through(&relay, &to, ONE_ETHER, &data);
            assert!(r.ok && !worked(&r), "kind {kind:x}");
        }
        assert_eq!(s.token_balance(&token, &relay), Word::ZERO);
    }
    assert_eq!((s.held(&s.usdc), s.held(&s.xlm)), (50, 10 * XLM as i128));
}

#[test]
fn a_made_up_balance_cannot_be_cashed_in() {
    // The thief writes themselves a balance where a token would keep it, in a contract of their own,
    // then borrows the real token's code to pay it out.
    let s = setup();
    let thief = Address::generate(&s.e);
    let token = s.evm.link_token(&s.usdc).to_array();
    s.deposit(&s.usdc, &[7; 20], 50);
    for kind in [DELEGATE_CALL, CALL_CODE] {
        let mut write = Vec::new();
        for nonce in 0..4 {
            // Both the thief and any contract they are about to make are given a balance.
            let owner = if nonce == 0 { s.me } else { s.next_contract(nonce) };
            let mut place = address(&owner);
            place.0[3] = 1 << 56;
            write.extend_from_slice(&[0x60, 50, 0x7f]);
            write.extend_from_slice(&place.to_bytes());
            write.push(0x55);
        }
        let relay = s.relay_after(&write, kind, false);
        let r = s.through(&relay, &token, Word::ZERO, &withdraw_token(&thief, 50));
        assert!(r.ok && !worked(&r), "kind {kind:x}");
    }
    assert_eq!(TokenClient::new(&s.e, &s.usdc).balance(&thief), 0);
    assert_eq!(s.held(&s.usdc), 50);
}

#[test]
fn a_read_only_call_cannot_move_money() {
    let s = setup();
    let token = s.evm.link_token(&s.usdc).to_array();
    let relay = s.relay(STATIC_CALL, false);
    s.deposit(&s.usdc, &relay, 50);
    for data in [
        transfer(&s.me, 1),
        withdraw_token(&s.user, 1),
        abi(0x095ea7b3, &[address(&s.me), Word::ONE]),
    ] {
        assert!(!worked(&s.through(&relay, &token, Word::ZERO, &data)));
    }
    assert!(worked(&s.through(&relay, &token, Word::ZERO, &abi(0x18160ddd, &[]))));
    assert_eq!(s.token_balance(&token, &relay), Word::new(50));
}

#[test]
fn nobody_can_create_a_fake_token() {
    let s = setup();
    let token = s.evm.link_token(&s.usdc);
    let note = bytes(&s.evm.code(&token));
    assert!(note.starts_with(b"\xefSTELLAR"));
    assert_eq!(s.create(&note), None);
    assert_eq!(s.create(&note[..1]), None);
    assert!(s.create(&note[1..]).is_some());
}

#[test]
fn nothing_moves_without_the_owners_approval() {
    let s = setup();
    s.deposit(&s.xlm, &s.me, XLM);
    s.e.set_auths(&[]);
    let nothing = BytesN::from_array(&s.e, &[0; 32]);
    let me = BytesN::from_array(&s.e, &s.me);
    assert!(s.evm.try_deposit(&s.user, &s.xlm, &me, &1).is_err());
    assert!(s.evm.try_call(&s.user, &Some(me.clone()), &nothing, &Bytes::new(&s.e)).is_err());
    // The contract holds the money, so acting as the contract itself must not work either.
    assert!(s.evm.try_deposit(&s.evm.address, &s.xlm, &me, &1).is_err());
    assert!(s.evm.try_call(&s.evm.address, &Some(me), &nothing, &Bytes::new(&s.e)).is_err());
    assert_eq!(s.balance(&s.me), ONE_ETHER);
}

#[test]
fn the_contract_cannot_deposit_its_own_money() {
    // Even with every approval given, moving money from the contract to itself adds nothing.
    let s = setup();
    s.deposit(&s.xlm, &s.me, XLM);
    let me = BytesN::from_array(&s.e, &s.me);
    let r = s.evm.try_deposit(&s.evm.address, &s.xlm, &me, &(XLM as i128));
    assert_eq!(r, Err(Ok(Error::BadAmount)));
    for amount in [0, -1, i128::MIN] {
        assert_eq!(s.evm.try_deposit(&s.user, &s.xlm, &me, &amount), Err(Ok(Error::BadAmount)));
    }
}

/// A Stellar token that keeps a tenth of every payment, or lies about what arrived.
#[contract]
struct OddToken;

#[contractimpl]
impl OddToken {
    pub fn set(e: Env, gives: i128) {
        e.storage().instance().set(&symbol_short!("gives"), &gives);
    }

    pub fn balance(e: Env, _id: Address) -> i128 {
        e.storage().instance().get(&symbol_short!("held")).unwrap_or(0)
    }

    pub fn transfer(e: Env, _from: Address, _to: Address, _amount: i128) {
        let gives: i128 = e.storage().instance().get(&symbol_short!("gives")).unwrap();
        e.storage()
            .instance()
            .set(&symbol_short!("held"), &(Self::balance(e.clone(), _to) + gives));
    }
}

#[test]
fn only_what_really_arrives_is_counted() {
    let s = setup();
    let odd = s.e.register(OddToken, ());
    let token = s.evm.link_token(&odd).to_array();
    OddTokenClient::new(&s.e, &odd).set(&90);
    s.deposit(&odd, &s.me, 100);
    assert_eq!(s.token_balance(&token, &s.me), Word::new(90));
    OddTokenClient::new(&s.e, &odd).set(&1000);
    let me = BytesN::from_array(&s.e, &s.me);
    assert_eq!(s.evm.try_deposit(&s.user, &odd, &me, &100), Err(Ok(Error::BadAmount)));
}

#[contract]
struct Oracle;

#[contractimpl]
impl Oracle {
    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let known = asset == Asset::Other(Symbol::new(&e, "XLM"));
        known.then_some(PriceData {
            price: 11_089_081_631_011,
            timestamp: 1_798_504_200,
        })
    }
}

#[test]
fn a_stellar_price_feed_answers_like_chainlink() {
    let s = setup();
    let oracle = s.e.register(Oracle, ());
    let link = |oracle: &Address, name: &str| s.evm.link_feed(oracle, &Asset::Other(Symbol::new(&s.e, name))).to_array();
    let feed = link(&oracle, "XLM");
    assert_eq!(s.read(&feed, &abi(0x313ce567, &[])), Word::new(8));
    assert_eq!(s.read(&feed, &abi(0x50d25bcd, &[])), Word::new(11_089_081));
    let round = bytes(&s.call(&s.user, &feed, Word::ZERO, &abi(0xfeaf968c, &[])).output);
    assert_eq!(round.len(), 160);
    assert_eq!(Word::from_slice(&round[32..64]), Word::new(11_089_081));
    assert_eq!(Word::from_slice(&round[96..128]), Word::new(1_798_504_200));

    // An unknown asset or something that is not a price feed is refused. It does not stop the transaction.
    for other in [link(&oracle, "NOPE"), link(&s.usdc, "XLM")] {
        assert_eq!(
            reason(&s.call(&s.user, &other, Word::ZERO, &abi(0x50d25bcd, &[]))),
            "The price feed has no price"
        );
    }
}
