//! Reads the signed transactions that Ethereum wallets produce (legacy, EIP-2930 and EIP-1559).
use crate::machine::Transaction;
use crate::word::Word;
use crate::world::{keccak, Address, Log};
use alloc::vec::Vec;
use soroban_sdk::{Bytes, BytesN, Env};

pub struct SignedTx {
    /// None for the oldest format, which did not say which network it was for.
    pub chain_id: Option<u64>,
    pub nonce: u64,
    pub gas_limit: u64,
    pub max_fee: Word,
    pub priority_fee: Word,
    pub to: Option<Address>,
    pub value: Word,
    pub data: Vec<u8>,
    pub access_list: Vec<(Address, Vec<Word>)>,
    /// The exact bytes the wallet hashed and signed.
    pub signed_bytes: Vec<u8>,
    pub signature: [u8; 64],
    pub recovery_id: u32,
}

struct Item<'a> {
    list: bool,
    body: &'a [u8],
    end: usize,
}

fn item(b: &[u8], at: usize) -> Option<Item<'_>> {
    let first = *b.get(at)?;
    let (list, short, long) = if first >= 0xc0 { (true, 0xc0, 0xf7) } else { (false, 0x80, 0xb7) };
    if first < 0x80 {
        return Some(Item {
            list: false,
            body: &b[at..at + 1],
            end: at + 1,
        });
    }
    let (start, len) = if first <= long {
        (at + 1, (first - short) as usize)
    } else {
        let n = (first - long) as usize;
        let size = b.get(at + 1..at + 1 + n)?;
        if n > 4 || size[0] == 0 {
            return None;
        }
        let len = size.iter().fold(0usize, |t, x| t << 8 | *x as usize);
        if len < 56 {
            return None;
        }
        (at + 1 + n, len)
    };
    let end = start.checked_add(len)?;
    let body = b.get(start..end)?;
    if !list && len == 1 && body[0] < 0x80 {
        return None;
    }
    Some(Item { list, body, end })
}

fn number(i: &Item) -> Option<u64> {
    if i.list || i.body.len() > 8 || i.body.first() == Some(&0) {
        return None;
    }
    Some(i.body.iter().fold(0, |t, x| t << 8 | *x as u64))
}

fn word(i: &Item) -> Option<Word> {
    if i.list || i.body.len() > 32 || i.body.first() == Some(&0) {
        return None;
    }
    Some(Word::from_slice(i.body))
}

fn items<'a>(b: &'a [u8]) -> Option<Vec<Item<'a>>> {
    let mut all = Vec::with_capacity(12);
    let mut at = 0;
    while at < b.len() {
        let i = item(b, at)?;
        at = i.end;
        all.push(i);
    }
    Some(all)
}

fn access_list(i: &Item) -> Option<Vec<(Address, Vec<Word>)>> {
    if !i.list {
        return None;
    }
    let mut out = Vec::new();
    for entry in items(i.body)? {
        let pair = items(entry.body)?;
        if !entry.list || pair.len() != 2 || pair[0].list || !pair[1].list {
            return None;
        }
        let mut keys = Vec::new();
        for k in items(pair[1].body)? {
            if k.list || k.body.len() != 32 {
                return None;
            }
            keys.push(Word::from_slice(k.body));
        }
        out.push((pair[0].body.try_into().ok()?, keys));
    }
    Some(out)
}

pub fn put_number(out: &mut Vec<u8>, n: u64) {
    let b = n.to_be_bytes();
    let b = &b[n.leading_zeros() as usize / 8..];
    if b.len() == 1 && b[0] < 0x80 {
        out.push(b[0]);
    } else {
        out.push(0x80 + b.len() as u8);
        out.extend_from_slice(b);
    }
}

fn put_length(out: &mut Vec<u8>, base: u8, len: usize) {
    if len < 56 {
        out.push(base + len as u8);
    } else {
        let b = (len as u32).to_be_bytes();
        let b = &b[(len as u32).leading_zeros() as usize / 8..];
        out.push(base + 55 + b.len() as u8);
        out.extend_from_slice(b);
    }
}

fn put_bytes(out: &mut Vec<u8>, b: &[u8]) {
    if b.len() != 1 || b[0] >= 0x80 {
        put_length(out, 0x80, b.len());
    }
    out.extend_from_slice(b);
}

fn put_list(out: &mut Vec<u8>, body: &[u8]) {
    put_length(out, 0xc0, body.len());
    out.extend_from_slice(body);
}

/// Events in Ethereum's own encoding, so their hash can be compared with Ethereum's.
pub fn encode_logs(logs: &[Log]) -> Vec<u8> {
    let mut all = Vec::new();
    for l in logs {
        let mut topics = Vec::new();
        for t in &l.topics {
            put_bytes(&mut topics, &t.to_bytes());
        }
        let mut one = Vec::new();
        put_bytes(&mut one, &l.address);
        put_list(&mut one, &topics);
        put_bytes(&mut one, &l.data);
        put_list(&mut all, &one);
    }
    let mut out = Vec::new();
    put_list(&mut out, &all);
    out
}

impl SignedTx {
    /// The address whose key made the signature. A signature that fits no key stops the transaction.
    pub fn signer(&self, e: &Env) -> Address {
        let digest = e.crypto().keccak256(&Bytes::from_slice(e, &self.signed_bytes));
        let key = e
            .crypto()
            .secp256k1_recover(&digest, &BytesN::from_array(e, &self.signature), self.recovery_id);
        Word::from_bytes(&keccak(e, &key.to_array()[1..])).to_address()
    }

    pub fn into_transaction(self, from: Address) -> Transaction {
        Transaction {
            from,
            to: self.to,
            nonce: self.nonce,
            value: self.value,
            data: self.data,
            gas_limit: self.gas_limit,
            max_fee: self.max_fee,
            priority_fee: self.priority_fee,
            access_list: self.access_list,
        }
    }
}

pub fn parse(raw: &[u8]) -> Option<SignedTx> {
    let first = *raw.first()?;
    let kind = if first >= 0xc0 { 0 } else { first };
    let (count, nonce_at) = match kind {
        0 => (9, 0),
        1 => (11, 1),
        2 => (12, 1),
        _ => return None,
    };
    let outer = item(raw, (kind > 0) as usize)?;
    if !outer.list || outer.end != raw.len() {
        return None;
    }
    let f = items(outer.body)?;
    if f.len() != count {
        return None;
    }
    let v = number(&f[count - 3])?;
    let (chain_id, recovery_id) = if kind == 0 {
        match v {
            27 | 28 => (None, v - 27),
            35.. => (Some((v - 35) / 2), (v - 35) % 2),
            _ => return None,
        }
    } else {
        (Some(number(&f[0])?), v)
    };
    if recovery_id > 1 {
        return None;
    }
    let to_at = nonce_at + if kind == 2 { 4 } else { 3 };
    let to = match f[to_at].body.len() {
        0 => None,
        20 if !f[to_at].list => Some(f[to_at].body.try_into().ok()?),
        _ => return None,
    };
    if f[to_at + 2].list {
        return None;
    }
    let mut body = outer.body[..f[count - 4].end].to_vec();
    if let (0, Some(id)) = (kind, chain_id) {
        put_number(&mut body, id);
        body.extend_from_slice(&[0x80, 0x80]);
    }
    let mut signed_bytes = Vec::with_capacity(body.len() + 6);
    if kind > 0 {
        signed_bytes.push(kind);
    }
    put_list(&mut signed_bytes, &body);
    let (tip, fee) = (word(&f[nonce_at + 1])?, word(&f[to_at - 2])?);
    let mut signature = [0; 64];
    signature[..32].copy_from_slice(&word(&f[count - 2])?.to_bytes());
    signature[32..].copy_from_slice(&word(&f[count - 1])?.to_bytes());
    Some(SignedTx {
        chain_id,
        nonce: number(&f[nonce_at])?,
        gas_limit: number(&f[to_at - 1])?,
        max_fee: fee,
        priority_fee: tip,
        to,
        value: word(&f[to_at + 1])?,
        data: f[to_at + 2].body.to_vec(),
        access_list: if kind == 0 { Vec::new() } else { access_list(&f[to_at + 3])? },
        signed_bytes,
        signature,
        recovery_id: recovery_id as u32,
    })
}
