//! Works out Ethereum's state root, the single hash that covers every account and storage slot.
use soroban_sdk::Env;
use verbatim::word::Word;
use verbatim::world::{keccak, World};

fn length(base: u8, n: usize) -> Vec<u8> {
    if n < 56 {
        return vec![base + n as u8];
    }
    let b: Vec<u8> = n.to_be_bytes().into_iter().skip_while(|x| *x == 0).collect();
    [vec![base + 55 + b.len() as u8], b].concat()
}

fn bytes(b: &[u8]) -> Vec<u8> {
    if b.len() == 1 && b[0] < 0x80 {
        return b.to_vec();
    }
    [length(0x80, b.len()), b.to_vec()].concat()
}

fn list(parts: &[Vec<u8>]) -> Vec<u8> {
    let body = parts.concat();
    [length(0xc0, body.len()), body].concat()
}

fn number(w: Word) -> Vec<u8> {
    let b: Vec<u8> = w.to_bytes().into_iter().skip_while(|x| *x == 0).collect();
    bytes(&b)
}

fn path(nibbles: &[u8], leaf: bool) -> Vec<u8> {
    let odd = nibbles.len() % 2;
    let mut n = vec![2 * leaf as u8 + odd as u8];
    if odd == 0 {
        n.push(0);
    }
    n.extend_from_slice(nibbles);
    bytes(&n.chunks(2).map(|c| c[0] << 4 | c[1]).collect::<Vec<u8>>())
}

type Entry = (Vec<u8>, Vec<u8>);

fn node(e: &Env, items: &[Entry], depth: usize) -> Vec<u8> {
    if items.len() == 1 {
        return list(&[path(&items[0].0[depth..], true), bytes(&items[0].1)]);
    }
    let (first, last) = (&items[0].0, &items[items.len() - 1].0);
    let shared = (depth..64).take_while(|i| first[*i] == last[*i]).count();
    if shared > 0 {
        return list(&[path(&first[depth..depth + shared], false), child(e, items, depth + shared)]);
    }
    let mut parts = Vec::new();
    for n in 0..16 {
        let under: Vec<Entry> = items.iter().filter(|i| i.0[depth] == n).cloned().collect();
        parts.push(if under.is_empty() {
            vec![0x80]
        } else {
            child(e, &under, depth + 1)
        });
    }
    parts.push(vec![0x80]);
    list(&parts)
}

fn child(e: &Env, items: &[Entry], depth: usize) -> Vec<u8> {
    let n = node(e, items, depth);
    if n.len() < 32 {
        n
    } else {
        bytes(&keccak(e, &n))
    }
}

fn root(e: &Env, items: Vec<(Vec<u8>, Vec<u8>)>) -> [u8; 32] {
    if items.is_empty() {
        return keccak(e, &[0x80]);
    }
    let mut hashed: Vec<Entry> = items
        .into_iter()
        .map(|(k, v)| (keccak(e, &k).iter().flat_map(|b| [b >> 4, b & 15]).collect(), v))
        .collect();
    hashed.sort();
    keccak(e, &node(e, &hashed, 0))
}

pub fn state_root(e: &Env, w: &World) -> [u8; 32] {
    let mut all = Vec::new();
    for (i, a) in w.accounts.iter().enumerate().filter(|(i, _)| !w.is_empty(*i)) {
        let slots = w.slots.iter().filter(|s| s.account == i && !s.value.is_zero());
        let storage = root(e, slots.map(|s| (s.key.to_bytes().to_vec(), number(s.value))).collect());
        let code = if a.code_hash == [0; 32] { keccak(e, &[]) } else { a.code_hash };
        let account = list(&[number(Word::new(a.nonce)), number(a.balance), bytes(&storage), bytes(&code)]);
        all.push((a.address.to_vec(), account));
    }
    root(e, all)
}
