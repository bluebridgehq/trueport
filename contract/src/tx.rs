//! Reads the signed transactions that Ethereum wallets produce (legacy, EIP-2930 and EIP-1559).
use crate::word::Word;
use crate::world::Address;
use alloc::vec::Vec;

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
