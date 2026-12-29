//! One small function per Ethereum instruction, reached through a table.
//!
//! The shape matters. Stellar's meter charges for a whole function body when it is entered, including
//! the branches that are not taken, so one large `match` pays for every instruction at every step.
//! Written that way a step cost about 60,000 units. Small functions bring it down to a few hundred.
use crate::gas;
use crate::machine::{Machine, Message, Rules};
use crate::precompile;
use crate::word::Word;
use crate::world::{keccak, Address, Code, Log};
use alloc::vec::Vec;

/// Why a contract stopped running.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Stop {
    Done,
    /// The contract refused. Unused gas goes back to the caller.
    Revert,
    /// Broke a rule or ran out of gas. All gas given to the call is lost.
    Fail,
}

pub type Next = Result<(), Stop>;

/// One contract while it runs.
pub struct Run<'r, 'e> {
    pub machine: &'r mut Machine<'e>,
    pub call: &'r Message,
    pub code: &'r Code,
    pub pc: usize,
    pub gas: u64,
    pub stack: Vec<Word>,
    pub memory: Vec<u8>,
    /// What the last inner call gave back.
    pub returned: Vec<u8>,
    pub output: Vec<u8>,
}

impl<'r, 'e> Run<'r, 'e> {
    pub fn new(machine: &'r mut Machine<'e>, call: &'r Message, code: &'r Code, gas: u64) -> Run<'r, 'e> {
        Run {
            machine,
            call,
            code,
            pc: 0,
            gas,
            stack: Vec::with_capacity(64),
            memory: Vec::with_capacity(512),
            returned: Vec::new(),
            output: Vec::new(),
        }
    }

    pub fn go(&mut self) -> Stop {
        loop {
            let op = self.code.bytes.get(self.pc).copied().unwrap_or(0);
            let i = &TABLE[op as usize];
            let height = self.stack.len();
            if height < i.takes as usize || height > i.room as usize || self.gas < i.gas as u64 {
                return Stop::Fail;
            }
            self.pc += 1;
            self.gas -= i.gas as u64;
            if let Err(stop) = (i.run)(self) {
                return stop;
            }
        }
    }

    /// The table has already made sure that enough values are there.
    #[inline(always)]
    pub fn pop(&mut self) -> Word {
        self.stack.pop().unwrap_or_default()
    }

    #[inline(always)]
    fn put(&mut self, w: Word) -> Next {
        self.stack.push(w);
        Ok(())
    }

    #[inline(always)]
    fn put_small(&mut self, x: u64) -> Next {
        self.put(Word::new(x))
    }

    #[inline(always)]
    pub fn charge(&mut self, gas: u64) -> Next {
        if self.gas < gas {
            return Err(Stop::Fail);
        }
        self.gas -= gas;
        Ok(())
    }

    /// Makes a stretch of memory usable, charging for any growth.
    #[inline]
    pub fn reach(&mut self, at: Word, len: Word) -> Result<(usize, usize), Stop> {
        if len.is_zero() {
            return Ok((0, 0));
        }
        match (at.small(), len.small()) {
            (Some(a), Some(l)) if a < 1 << 32 && l < 1 << 32 => {
                let end = (a + l) as usize;
                if end > self.memory.len() {
                    self.grow(end)?;
                }
                Ok((a as usize, l as usize))
            }
            _ => Err(Stop::Fail),
        }
    }

    #[inline(never)]
    fn grow(&mut self, end: usize) -> Next {
        let (old, new) = (self.memory.len() as u64 / 32, gas::words(end));
        self.charge(gas::memory(new) - gas::memory(old))?;
        self.memory.resize(new as usize * 32, 0);
        Ok(())
    }

    #[inline(never)]
    pub fn pop_range(&mut self) -> Result<(usize, usize), Stop> {
        let (at, len) = (self.pop(), self.pop());
        self.reach(at, len)
    }

    fn writable(&self) -> Next {
        if self.call.read_only {
            Err(Stop::Fail)
        } else {
            Ok(())
        }
    }

    /// Charges for using an account, which costs more the first time.
    #[inline(never)]
    pub fn touch(&mut self, address: &Address) -> Result<usize, Stop> {
        let world = &mut self.machine.world;
        let a = world.account(address);
        let known = world.warm_account(a) || precompile::is_one(self.machine.block.rules, address);
        self.charge(if known { gas::WARM } else { gas::COLD_ACCOUNT })?;
        Ok(a)
    }

    fn pop_account(&mut self) -> Result<usize, Stop> {
        let address = self.pop().to_address();
        self.touch(&address)
    }
}

/// Copies from a source that is treated as if it had endless zeros after it.
fn copy_in(memory: &mut [u8], source: &[u8], to: usize, from: Word, len: usize) {
    let from = from.small().map_or(source.len(), |f| (f as usize).min(source.len()));
    let have = len.min(source.len() - from);
    memory[to..to + have].copy_from_slice(&source[from..from + have]);
    memory[to + have..to + len].fill(0);
}

#[inline(always)]
fn two(r: &mut Run, make: impl Fn(Word, Word) -> Word) -> Next {
    let a = r.pop();
    if let Some(b) = r.stack.last_mut() {
        *b = make(a, *b);
    }
    Ok(())
}

#[inline(always)]
fn one(r: &mut Run, make: impl Fn(Word) -> Word) -> Next {
    if let Some(a) = r.stack.last_mut() {
        *a = make(*a);
    }
    Ok(())
}

/// Instructions that turn the top two values into one.
macro_rules! pairs {
    ($($name:ident: |$a:ident, $b:ident| $made:expr;)*) => {
        $(fn $name(r: &mut Run) -> Next {
            two(r, |$a, $b| $made)
        })*
    };
}

pairs! {
    add: |a, b| a.add(b);
    mul: |a, b| a.mul(b);
    sub: |a, b| a.sub(b);
    div: |a, b| a.div_rem(b).0;
    sdiv: |a, b| a.sdiv(b);
    rem: |a, b| a.div_rem(b).1;
    srem: |a, b| a.srem(b);
    sign_extend: |byte, x| x.sign_extend(byte);
    lt: |a, b| Word::new(a.lt(&b) as u64);
    gt: |a, b| Word::new(b.lt(&a) as u64);
    slt: |a, b| Word::new(a.slt(&b) as u64);
    sgt: |a, b| Word::new(b.slt(&a) as u64);
    eq: |a, b| Word::new((a == b) as u64);
    and: |a, b| a.zip(b, |x, y| x & y);
    or: |a, b| a.zip(b, |x, y| x | y);
    xor: |a, b| a.zip(b, |x, y| x ^ y);
    byte: |i, x| Word::new(x.byte(i));
    shl: |n, x| x.shl(shift(n));
    shr: |n, x| x.shr(shift(n));
    sar: |n, x| x.sar(shift(n));
}

fn shift(n: Word) -> u32 {
    n.small().map_or(256, |x| x.min(256)) as u32
}

/// Instructions that put one value on the stack.
macro_rules! facts {
    ($($name:ident: |$r:ident| $made:expr;)*) => {
        $(fn $name($r: &mut Run) -> Next {
            let w = $made;
            $r.put(w)
        })*
    };
}

facts! {
    address: |r| Word::from_address(&r.machine.world.accounts[r.call.account].address);
    origin: |r| Word::from_address(&r.machine.origin);
    caller: |r| Word::from_address(&r.call.caller);
    call_value: |r| r.call.value;
    call_data_size: |r| Word::new(r.call.data.len() as u64);
    code_size: |r| Word::new(r.code.bytes.len() as u64);
    gas_price: |r| r.machine.price;
    return_data_size: |r| Word::new(r.returned.len() as u64);
    coinbase: |r| Word::from_address(&r.machine.block.coinbase);
    timestamp: |r| Word::new(r.machine.block.timestamp);
    number: |r| Word::new(r.machine.block.number);
    random: |r| r.machine.block.random;
    gas_limit: |r| Word::new(r.machine.block.gas_limit);
    chain_id: |r| Word::new(r.machine.block.chain_id);
    self_balance: |r| r.machine.world.accounts[r.call.account].balance;
    base_fee: |r| r.machine.block.base_fee;
    blob_base_fee: |r| r.machine.block.blob_base_fee;
}

fn stop(_: &mut Run) -> Next {
    Err(Stop::Done)
}

fn unknown(_: &mut Run) -> Next {
    Err(Stop::Fail)
}

fn add_mod(r: &mut Run) -> Next {
    let (a, b) = (r.pop(), r.pop());
    one(r, |n| a.add_mod(b, n))
}

fn mul_mod(r: &mut Run) -> Next {
    let (a, b) = (r.pop(), r.pop());
    one(r, |n| a.mul_mod(b, n))
}

fn exp(r: &mut Run) -> Next {
    let (base, exponent) = (r.pop(), r.pop());
    r.charge(50 * exponent.bits().div_ceil(8) as u64)?;
    r.put(base.pow(exponent))
}

fn is_zero(r: &mut Run) -> Next {
    one(r, |a| Word::new(a.is_zero() as u64))
}

fn not(r: &mut Run) -> Next {
    one(r, |a| a.not())
}

fn leading_zeros(r: &mut Run) -> Next {
    if r.machine.block.rules < Rules::Osaka {
        return Err(Stop::Fail);
    }
    one(r, |a| Word::new(256 - a.bits() as u64))
}

fn hash(r: &mut Run) -> Next {
    let (at, len) = r.pop_range()?;
    r.charge(6 * gas::words(len))?;
    let hash = keccak(r.machine.env, &r.memory[at..at + len]);
    r.put(Word::from_bytes(&hash))
}

fn balance(r: &mut Run) -> Next {
    let a = r.pop_account()?;
    r.put(r.machine.world.accounts[a].balance)
}

fn call_data_load(r: &mut Run) -> Next {
    let at = r.pop();
    let data = &r.call.data[..];
    let w = match at.small() {
        Some(i) if i < data.len() as u64 => {
            let i = i as usize;
            match data.get(i..i + 32) {
                Some(b) => Word::from_bytes(b.try_into().unwrap_or(&[0; 32])),
                None => Word::from_slice(&data[i..]).shl(8 * (32 - (data.len() - i) as u32)),
            }
        }
        _ => Word::ZERO,
    };
    r.put(w)
}

fn call_data_copy(r: &mut Run) -> Next {
    let (to, from, len) = (r.pop(), r.pop(), r.pop());
    let (to, len) = r.reach(to, len)?;
    r.charge(3 * gas::words(len))?;
    copy_in(&mut r.memory, &r.call.data, to, from, len);
    Ok(())
}

fn code_copy(r: &mut Run) -> Next {
    let (to, from, len) = (r.pop(), r.pop(), r.pop());
    let (to, len) = r.reach(to, len)?;
    r.charge(3 * gas::words(len))?;
    copy_in(&mut r.memory, &r.code.bytes, to, from, len);
    Ok(())
}

fn other_code_size(r: &mut Run) -> Next {
    let a = r.pop_account()?;
    let size = r.machine.world.code(a).bytes.len();
    r.put_small(size as u64)
}

fn other_code_copy(r: &mut Run) -> Next {
    let a = r.pop_account()?;
    let (to, from, len) = (r.pop(), r.pop(), r.pop());
    let (to, len) = r.reach(to, len)?;
    r.charge(3 * gas::words(len))?;
    let other = r.machine.world.code(a);
    copy_in(&mut r.memory, &other.bytes, to, from, len);
    Ok(())
}

fn return_data_copy(r: &mut Run) -> Next {
    let (to, from, len) = (r.pop(), r.pop(), r.pop());
    let end = from.small().zip(len.small()).and_then(|(a, b)| a.checked_add(b));
    if end.is_none_or(|e| e > r.returned.len() as u64) {
        return Err(Stop::Fail);
    }
    let (to, len) = r.reach(to, len)?;
    r.charge(3 * gas::words(len))?;
    copy_in(&mut r.memory, &r.returned, to, from, len);
    Ok(())
}

fn other_code_hash(r: &mut Run) -> Next {
    let a = r.pop_account()?;
    let world = &r.machine.world;
    let hash = if world.is_empty(a) {
        Word::ZERO
    } else if world.accounts[a].code_hash == [0; 32] {
        Word::from_bytes(&keccak(r.machine.env, &[]))
    } else {
        Word::from_bytes(&world.accounts[a].code_hash)
    };
    r.put(hash)
}

/// BLOCKHASH and BLOBHASH. Stellar does not show contracts old ledger hashes, and we take no blobs.
fn no_hash(r: &mut Run) -> Next {
    one(r, |_| Word::ZERO)
}

fn drop_top(r: &mut Run) -> Next {
    r.pop();
    Ok(())
}

fn load(r: &mut Run) -> Next {
    let at = r.pop();
    let (at, _) = r.reach(at, Word::new(32))?;
    let w = match r.memory[at..].first_chunk() {
        Some(b) => Word::from_bytes(b),
        None => return Err(Stop::Fail),
    };
    r.put(w)
}

fn store(r: &mut Run) -> Next {
    let (at, value) = (r.pop(), r.pop());
    let (at, _) = r.reach(at, Word::new(32))?;
    if let Some(b) = r.memory[at..].first_chunk_mut() {
        *b = value.to_bytes();
    }
    Ok(())
}

fn store_byte(r: &mut Run) -> Next {
    let (at, value) = (r.pop(), r.pop());
    let (at, _) = r.reach(at, Word::ONE)?;
    r.memory[at] = value.0[0] as u8;
    Ok(())
}

fn slot_load(r: &mut Run) -> Next {
    let key = r.pop();
    let world = &mut r.machine.world;
    let s = world.slot(r.call.account, key);
    let value = world.slots[s].value;
    let known = world.warm_slot(s);
    r.charge(if known { gas::WARM } else { gas::COLD_SLOT })?;
    r.put(value)
}

/// SSTORE, with the prices and refunds of EIP-2200, 2929 and 3529.
fn slot_store(r: &mut Run) -> Next {
    r.writable()?;
    if r.gas <= gas::CALL_STIPEND {
        return Err(Stop::Fail);
    }
    let (key, new) = (r.pop(), r.pop());
    let world = &mut r.machine.world;
    let i = world.slot(r.call.account, key);
    let mut cost = if world.warm_slot(i) { 0 } else { gas::COLD_SLOT };
    let (original, now) = (world.slots[i].original, world.slots[i].value);
    cost += if new == now || original != now {
        gas::WARM
    } else if original.is_zero() {
        20000
    } else {
        2900
    };
    if new != now {
        world.refund += refund(original, now, new);
        world.set_slot(i, new);
    }
    r.charge(cost)
}

fn refund(original: Word, now: Word, new: Word) -> i64 {
    let mut back = 0;
    if !original.is_zero() {
        back += 4800 * (new.is_zero() as i64 - now.is_zero() as i64);
    }
    if original != now && original == new {
        back += if original.is_zero() { 19900 } else { 2800 };
    }
    back
}

fn jump_to(r: &mut Run, to: Word) -> Next {
    match to.small() {
        Some(t) if t < 1 << 32 && r.code.can_jump_to(t as usize) => {
            r.pc = t as usize;
            Ok(())
        }
        _ => Err(Stop::Fail),
    }
}

fn jump(r: &mut Run) -> Next {
    let to = r.pop();
    jump_to(r, to)
}

fn jump_if(r: &mut Run) -> Next {
    let (to, condition) = (r.pop(), r.pop());
    if condition.is_zero() {
        Ok(())
    } else {
        jump_to(r, to)
    }
}

fn position(r: &mut Run) -> Next {
    r.put_small(r.pc as u64 - 1)
}

fn memory_size(r: &mut Run) -> Next {
    r.put_small(r.memory.len() as u64)
}

fn gas_left(r: &mut Run) -> Next {
    r.put_small(r.gas)
}

fn nothing(_: &mut Run) -> Next {
    Ok(())
}

fn transient_load(r: &mut Run) -> Next {
    let key = r.pop();
    r.put(r.machine.world.transient(r.call.account, key))
}

fn transient_store(r: &mut Run) -> Next {
    r.writable()?;
    let (key, value) = (r.pop(), r.pop());
    r.machine.world.set_transient(r.call.account, key, value);
    Ok(())
}

fn memory_copy(r: &mut Run) -> Next {
    let (to, from, len) = (r.pop(), r.pop(), r.pop());
    r.reach(if from.lt(&to) { to } else { from }, len)?;
    let ((to, _), (from, len)) = (r.reach(to, len)?, r.reach(from, len)?);
    r.charge(3 * gas::words(len))?;
    r.memory.copy_within(from..from + len, to);
    Ok(())
}

fn push0(r: &mut Run) -> Next {
    r.put(Word::ZERO)
}

fn push1(r: &mut Run) -> Next {
    let x = r.code.bytes.get(r.pc).copied().unwrap_or(0);
    r.pc += 1;
    r.put_small(x as u64)
}

fn push2(r: &mut Run) -> Next {
    match r.code.bytes.get(r.pc..r.pc + 2) {
        Some(b) => {
            r.pc += 2;
            r.put_small((b[0] as u64) << 8 | b[1] as u64)
        }
        None => push_last(r),
    }
}

/// PUSH3 to PUSH8.
fn push_small(r: &mut Run) -> Next {
    let n = r.code.bytes[r.pc - 1] as usize - 0x5f;
    match r.code.bytes.get(r.pc..r.pc + n) {
        Some(b) => {
            r.pc += n;
            r.put_small(b.iter().fold(0, |x, b| x << 8 | *b as u64))
        }
        None => push_last(r),
    }
}

/// PUSH9 to PUSH32, by reading the 32 bytes that end where the value ends.
fn push(r: &mut Run) -> Next {
    let n = r.code.bytes[r.pc - 1] as usize - 0x5f;
    let end = r.pc + n;
    let b = end
        .checked_sub(32)
        .and_then(|from| r.code.bytes.get(from..end))
        .and_then(|b| b.first_chunk());
    match b {
        Some(b) => {
            r.pc = end;
            r.put(Word::from_bytes(b).low_bytes(n))
        }
        None => push_last(r),
    }
}

/// A push near either end of the code. Past the end everything reads as zero.
#[inline(never)]
fn push_last(r: &mut Run) -> Next {
    let code = &r.code.bytes[..];
    let n = code[r.pc - 1] as usize - 0x5f;
    let have = &code[r.pc.min(code.len())..(r.pc + n).min(code.len())];
    let missing = n - have.len();
    let w = Word::from_slice(have).shl(8 * missing as u32);
    r.pc += n;
    r.put(w)
}

fn dup(r: &mut Run) -> Next {
    let depth = r.code.bytes[r.pc - 1] as usize - 0x7f;
    let w = r.stack[r.stack.len() - depth];
    r.put(w)
}

fn swap(r: &mut Run) -> Next {
    let depth = r.code.bytes[r.pc - 1] as usize - 0x8f;
    let top = r.stack.len() - 1;
    r.stack.swap(top, top - depth);
    Ok(())
}

fn log(r: &mut Run) -> Next {
    r.writable()?;
    let count = r.code.bytes[r.pc - 1] as usize - 0xa0;
    let (at, len) = r.pop_range()?;
    r.charge(375 * count as u64 + 8 * len as u64)?;
    let topics = (0..count).map(|_| r.pop()).collect();
    let address = r.machine.world.accounts[r.call.account].address;
    let data = r.memory[at..at + len].to_vec();
    r.machine.world.logs.push(Log { address, topics, data });
    Ok(())
}

fn give_back(r: &mut Run) -> Next {
    let (at, len) = r.pop_range()?;
    r.output = r.memory[at..at + len].to_vec();
    Err(Stop::Done)
}

fn revert(r: &mut Run) -> Next {
    let (at, len) = r.pop_range()?;
    r.output = r.memory[at..at + len].to_vec();
    Err(Stop::Revert)
}

/// CREATE and CREATE2.
fn create(r: &mut Run) -> Next {
    r.writable()?;
    let salted = r.code.bytes[r.pc - 1] == 0xf5;
    let value = r.pop();
    let (at, len) = r.pop_range()?;
    if len > gas::MAX_INIT_CODE {
        return Err(Stop::Fail);
    }
    let per_word = if salted { 8 } else { 2 };
    r.charge(gas::CREATE + per_word * gas::words(len))?;
    let init = r.memory[at..at + len].to_vec();
    let salt = if salted { Some(r.pop()) } else { None };
    let give = r.gas - r.gas / 64;
    let (made, o) = r.machine.create_inner(r.call, value, init, salt, give);
    r.gas = r.gas - give + o.gas;
    r.returned = o.output;
    r.put(made.map_or(Word::ZERO, |a| Word::from_address(&a)))
}

const CALL: u8 = 0xf1;
const CALL_CODE: u8 = 0xf2;
const DELEGATE_CALL: u8 = 0xf4;
const STATIC_CALL: u8 = 0xfa;

fn call(r: &mut Run) -> Next {
    let op = r.code.bytes[r.pc - 1];
    let wanted = r.pop();
    let address = r.pop().to_address();
    let value = if op == CALL || op == CALL_CODE { r.pop() } else { Word::ZERO };
    if op == CALL && !value.is_zero() {
        r.writable()?;
    }
    let (at, len) = r.pop_range()?;
    let (out, out_len) = r.pop_range()?;
    let target = r.touch(&address)?;
    let mut code = r.machine.world.code(target);
    if let Some(d) = r.machine.delegate(&code) {
        let d = r.touch(&d)?;
        code = r.machine.world.code(d);
    }
    if !value.is_zero() {
        let new = op == CALL && r.machine.world.is_empty(target);
        r.charge(gas::CALL_VALUE + if new { gas::NEW_ACCOUNT } else { 0 })?;
    }
    let most = r.gas - r.gas / 64;
    let mut give = wanted.small().map_or(most, |w| w.min(most));
    r.gas -= give;
    if !value.is_zero() {
        give += gas::CALL_STIPEND;
    }
    let me = r.machine.world.accounts[r.call.account].address;
    let inner = Message {
        account: if op == CALL || op == STATIC_CALL { target } else { r.call.account },
        caller: if op == DELEGATE_CALL { r.call.caller } else { me },
        value: if op == DELEGATE_CALL { r.call.value } else { value },
        data: r.memory[at..at + len].to_vec(),
        gas: give,
        read_only: r.call.read_only || op == STATIC_CALL,
        depth: r.call.depth + 1,
    };
    let payer = if value.is_zero() { None } else { Some(r.call.account) };
    let o = r.machine.call(inner, payer, &address, code);
    r.gas += o.gas;
    let n = out_len.min(o.output.len());
    r.memory[out..out + n].copy_from_slice(&o.output[..n]);
    r.returned = o.output;
    r.put_small(o.ok as u64)
}

/// SELFDESTRUCT after EIP-6780: it moves the balance, and only removes a contract made in this transaction.
fn self_destruct(r: &mut Run) -> Next {
    r.writable()?;
    let heir = r.pop().to_address();
    let me = r.call.account;
    let world = &mut r.machine.world;
    let heir = world.account(&heir);
    let mut cost = if world.warm_account(heir) { 0 } else { gas::COLD_ACCOUNT };
    let balance = world.accounts[me].balance;
    if !balance.is_zero() && world.is_empty(heir) {
        cost += gas::NEW_ACCOUNT;
    }
    if heir != me {
        world.transfer(me, heir, balance);
    }
    if world.accounts[me].created {
        world.set_balance(me, Word::ZERO);
        world.mark_destroyed(me);
    }
    r.charge(cost)?;
    Err(Stop::Done)
}

#[derive(Clone, Copy)]
struct Instruction {
    run: fn(&mut Run) -> Next,
    /// Fixed cost. Costs that depend on the values are charged by the function.
    gas: u16,
    takes: u8,
    /// The tallest stack it can start from without passing Ethereum's limit of 1024.
    room: u16,
}

static TABLE: [Instruction; 256] = table();

const fn table() -> [Instruction; 256] {
    let mut t = [Instruction {
        run: unknown,
        gas: 0,
        takes: 0,
        room: 1024,
    }; 256];
    macro_rules! set {
        ($($first:literal $(..= $last:literal)?: $run:ident, $gas:literal, $takes:literal, $leaves:literal;)*) => {$({
            let mut _last = $first;
            $(_last = $last;)?
            let mut op = $first;
            while op <= _last {
                t[op] = Instruction { run: $run, gas: $gas, takes: $takes, room: 1024 + $takes - $leaves };
                op += 1;
            }
        })*};
    }
    // Code, function, gas, how many values it takes, how many it leaves.
    set! {
        0x00: stop, 0, 0, 0;
        0x01: add, 3, 2, 1;
        0x02: mul, 5, 2, 1;
        0x03: sub, 3, 2, 1;
        0x04: div, 5, 2, 1;
        0x05: sdiv, 5, 2, 1;
        0x06: rem, 5, 2, 1;
        0x07: srem, 5, 2, 1;
        0x08: add_mod, 8, 3, 1;
        0x09: mul_mod, 8, 3, 1;
        0x0a: exp, 10, 2, 1;
        0x0b: sign_extend, 5, 2, 1;
        0x10: lt, 3, 2, 1;
        0x11: gt, 3, 2, 1;
        0x12: slt, 3, 2, 1;
        0x13: sgt, 3, 2, 1;
        0x14: eq, 3, 2, 1;
        0x15: is_zero, 3, 1, 1;
        0x16: and, 3, 2, 1;
        0x17: or, 3, 2, 1;
        0x18: xor, 3, 2, 1;
        0x19: not, 3, 1, 1;
        0x1a: byte, 3, 2, 1;
        0x1b: shl, 3, 2, 1;
        0x1c: shr, 3, 2, 1;
        0x1d: sar, 3, 2, 1;
        0x1e: leading_zeros, 5, 1, 1;
        0x20: hash, 30, 2, 1;
        0x30: address, 2, 0, 1;
        0x31: balance, 0, 1, 1;
        0x32: origin, 2, 0, 1;
        0x33: caller, 2, 0, 1;
        0x34: call_value, 2, 0, 1;
        0x35: call_data_load, 3, 1, 1;
        0x36: call_data_size, 2, 0, 1;
        0x37: call_data_copy, 3, 3, 0;
        0x38: code_size, 2, 0, 1;
        0x39: code_copy, 3, 3, 0;
        0x3a: gas_price, 2, 0, 1;
        0x3b: other_code_size, 0, 1, 1;
        0x3c: other_code_copy, 0, 4, 0;
        0x3d: return_data_size, 2, 0, 1;
        0x3e: return_data_copy, 3, 3, 0;
        0x3f: other_code_hash, 0, 1, 1;
        0x40: no_hash, 20, 1, 1;
        0x41: coinbase, 2, 0, 1;
        0x42: timestamp, 2, 0, 1;
        0x43: number, 2, 0, 1;
        0x44: random, 2, 0, 1;
        0x45: gas_limit, 2, 0, 1;
        0x46: chain_id, 2, 0, 1;
        0x47: self_balance, 5, 0, 1;
        0x48: base_fee, 2, 0, 1;
        0x49: no_hash, 3, 1, 1;
        0x4a: blob_base_fee, 2, 0, 1;
        0x50: drop_top, 2, 1, 0;
        0x51: load, 3, 1, 1;
        0x52: store, 3, 2, 0;
        0x53: store_byte, 3, 2, 0;
        0x54: slot_load, 0, 1, 1;
        0x55: slot_store, 0, 2, 0;
        0x56: jump, 8, 1, 0;
        0x57: jump_if, 10, 2, 0;
        0x58: position, 2, 0, 1;
        0x59: memory_size, 2, 0, 1;
        0x5a: gas_left, 2, 0, 1;
        0x5b: nothing, 1, 0, 0;
        0x5c: transient_load, 100, 1, 1;
        0x5d: transient_store, 100, 2, 0;
        0x5e: memory_copy, 3, 3, 0;
        0x5f: push0, 2, 0, 1;
        0x60: push1, 3, 0, 1;
        0x61: push2, 3, 0, 1;
        0x62..=0x67: push_small, 3, 0, 1;
        0x68..=0x7f: push, 3, 0, 1;
        0xf0: create, 0, 3, 1;
        0xf1..=0xf2: call, 0, 7, 1;
        0xf3: give_back, 0, 2, 0;
        0xf4: call, 0, 6, 1;
        0xf5: create, 0, 4, 1;
        0xfa: call, 0, 6, 1;
        0xfd: revert, 0, 2, 0;
        0xff: self_destruct, 5000, 1, 0;
    }
    let mut n = 0;
    while n < 16 {
        t[0x80 + n] = Instruction {
            run: dup,
            gas: 3,
            takes: n as u8 + 1,
            room: 1023,
        };
        t[0x90 + n] = Instruction {
            run: swap,
            gas: 3,
            takes: n as u8 + 2,
            room: 1024,
        };
        n += 1;
    }
    n = 0;
    while n < 5 {
        t[0xa0 + n] = Instruction {
            run: log,
            gas: 375,
            takes: n as u8 + 2,
            room: 1024,
        };
        n += 1;
    }
    t
}
