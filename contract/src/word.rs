//! 256 bit numbers, the only kind of number an Ethereum contract has.
//! Kept as four 64 bit parts, smallest first.

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Word(pub [u64; 4]);

impl Word {
    pub const ZERO: Word = Word([0; 4]);
    pub const ONE: Word = Word([1, 0, 0, 0]);
    pub const MAX: Word = Word([u64::MAX; 4]);

    #[inline]
    pub const fn new(x: u64) -> Word {
        Word([x, 0, 0, 0])
    }

    #[inline]
    pub fn from_bytes(b: &[u8; 32]) -> Word {
        let (p, _) = b.as_chunks::<8>();
        Word([
            u64::from_be_bytes(p[3]),
            u64::from_be_bytes(p[2]),
            u64::from_be_bytes(p[1]),
            u64::from_be_bytes(p[0]),
        ])
    }

    /// Reads up to 32 big endian bytes.
    pub fn from_slice(b: &[u8]) -> Word {
        let mut w = [0; 4];
        for (i, x) in b.iter().rev().enumerate() {
            w[i / 8] |= (*x as u64) << (i % 8 * 8);
        }
        Word(w)
    }

    pub fn from_address(a: &[u8; 20]) -> Word {
        Word::from_slice(a)
    }

    #[inline]
    pub fn to_bytes(self) -> [u8; 32] {
        let mut out = [0; 32];
        let (p, _) = out.as_chunks_mut::<8>();
        for (part, limb) in p.iter_mut().zip(self.0.iter().rev()) {
            *part = limb.to_be_bytes();
        }
        out
    }

    pub fn to_address(self) -> [u8; 20] {
        let b = self.to_bytes();
        let mut a = [0; 20];
        a.copy_from_slice(&b[12..]);
        a
    }

    #[inline]
    pub fn is_zero(&self) -> bool {
        self.0[0] | self.0[1] | self.0[2] | self.0[3] == 0
    }

    #[inline]
    pub fn is_negative(&self) -> bool {
        self.0[3] >> 63 == 1
    }

    /// The value if it fits in 64 bits.
    #[inline]
    pub fn small(&self) -> Option<u64> {
        if self.0[1] | self.0[2] | self.0[3] == 0 {
            Some(self.0[0])
        } else {
            None
        }
    }

    /// The number must not be negative.
    pub fn from_i128(x: i128) -> Word {
        Word([x as u64, (x >> 64) as u64, 0, 0])
    }

    pub fn to_i128(self) -> Option<i128> {
        if self.bits() > 127 {
            return None;
        }
        Some(self.0[0] as i128 | (self.0[1] as i128) << 64)
    }

    pub fn bits(&self) -> u32 {
        for i in (0..4).rev() {
            if self.0[i] != 0 {
                return 64 * i as u32 + 64 - self.0[i].leading_zeros();
            }
        }
        0
    }

    #[inline]
    pub fn add_carry(self, o: Word) -> (Word, bool) {
        let mut r = [0; 4];
        let mut carry = false;
        for i in 0..4 {
            let (x, a) = self.0[i].overflowing_add(o.0[i]);
            let (y, b) = x.overflowing_add(carry as u64);
            r[i] = y;
            carry = a | b;
        }
        (Word(r), carry)
    }

    #[inline]
    pub fn add(self, o: Word) -> Word {
        self.add_carry(o).0
    }

    #[inline]
    pub fn sub(self, o: Word) -> Word {
        let mut r = [0; 4];
        let mut borrow = false;
        for i in 0..4 {
            let (x, a) = self.0[i].overflowing_sub(o.0[i]);
            let (y, b) = x.overflowing_sub(borrow as u64);
            r[i] = y;
            borrow = a | b;
        }
        Word(r)
    }

    #[inline]
    pub fn lt(&self, o: &Word) -> bool {
        for i in (0..4).rev() {
            if self.0[i] != o.0[i] {
                return self.0[i] < o.0[i];
            }
        }
        false
    }

    #[inline]
    pub fn slt(&self, o: &Word) -> bool {
        match (self.is_negative(), o.is_negative()) {
            (true, false) => true,
            (false, true) => false,
            _ => self.lt(o),
        }
    }

    fn mul_wide(self, o: Word) -> [u64; 8] {
        let mut r = [0u64; 8];
        for i in 0..4 {
            if self.0[i] == 0 {
                continue;
            }
            let mut carry = 0u128;
            for j in 0..4 {
                let t = self.0[i] as u128 * o.0[j] as u128 + r[i + j] as u128 + carry;
                r[i + j] = t as u64;
                carry = t >> 64;
            }
            r[i + 4] = carry as u64;
        }
        r
    }

    pub fn mul(self, o: Word) -> Word {
        match (self.small(), o.small()) {
            (Some(a), Some(b)) => {
                let t = a as u128 * b as u128;
                Word([t as u64, (t >> 64) as u64, 0, 0])
            }
            _ => self.mul_long(o),
        }
    }

    #[inline(never)]
    fn mul_long(self, o: Word) -> Word {
        let mut r = [0u64; 4];
        for i in 0..4 {
            if self.0[i] == 0 {
                continue;
            }
            let mut carry = 0u128;
            for j in 0..4 - i {
                let t = self.0[i] as u128 * o.0[j] as u128 + r[i + j] as u128 + carry;
                r[i + j] = t as u64;
                carry = t >> 64;
            }
        }
        Word(r)
    }

    pub fn neg(self) -> Word {
        Word::ZERO.sub(self)
    }

    fn abs(self) -> Word {
        if self.is_negative() {
            self.neg()
        } else {
            self
        }
    }

    /// Dividing by zero gives zero, as Ethereum defines it.
    pub fn div_rem(self, o: Word) -> (Word, Word) {
        match (self.small(), o.small()) {
            (_, Some(0)) => (Word::ZERO, Word::ZERO),
            (Some(a), Some(b)) => (Word::new(a / b), Word::new(a % b)),
            _ if self.lt(&o) => (Word::ZERO, self),
            _ => self.div_long(o),
        }
    }

    #[inline(never)]
    fn div_long(self, o: Word) -> (Word, Word) {
        // Older contracts divide by a power of two to read which function was called.
        let top = o.bits() - 1;
        if o == Word::ONE.shl(top) {
            return (self.shr(top), self.zip(o.sub(Word::ONE), |x, y| x & y));
        }
        let n = self.0;
        divide(&[n[0], n[1], n[2], n[3], 0, 0, 0, 0], o)
    }

    pub fn sdiv(self, o: Word) -> Word {
        let q = self.abs().div_rem(o.abs()).0;
        if self.is_negative() != o.is_negative() {
            q.neg()
        } else {
            q
        }
    }

    pub fn srem(self, o: Word) -> Word {
        let r = self.abs().div_rem(o.abs()).1;
        if self.is_negative() {
            r.neg()
        } else {
            r
        }
    }

    pub fn add_mod(self, o: Word, m: Word) -> Word {
        if m.is_zero() {
            return Word::ZERO;
        }
        let (s, carry) = self.add_carry(o);
        divide(&[s.0[0], s.0[1], s.0[2], s.0[3], carry as u64, 0, 0, 0], m).1
    }

    pub fn mul_mod(self, o: Word, m: Word) -> Word {
        if m.is_zero() {
            return Word::ZERO;
        }
        divide(&self.mul_wide(o), m).1
    }

    pub fn pow(self, exponent: Word) -> Word {
        let (mut base, mut r) = (self, Word::ONE);
        for i in 0..exponent.bits() {
            if exponent.0[i as usize / 64] >> (i % 64) & 1 == 1 {
                r = r.mul(base);
            }
            base = base.mul(base);
        }
        r
    }

    pub fn shl(self, n: u32) -> Word {
        if n > 255 {
            return Word::ZERO;
        }
        let (skip, s) = (n as usize / 64, n % 64);
        let mut r = [0; 4];
        for i in skip..4 {
            r[i] = self.0[i - skip] << s;
            if s > 0 && i > skip {
                r[i] |= self.0[i - skip - 1] >> (64 - s);
            }
        }
        Word(r)
    }

    pub fn shr(self, n: u32) -> Word {
        if n > 255 {
            return Word::ZERO;
        }
        let (skip, s) = (n as usize / 64, n % 64);
        let mut r = [0; 4];
        for i in 0..4 - skip {
            r[i] = self.0[i + skip] >> s;
            if s > 0 && i + skip < 3 {
                r[i] |= self.0[i + skip + 1] << (64 - s);
            }
        }
        Word(r)
    }

    /// Shift right that keeps the sign.
    pub fn sar(self, n: u32) -> Word {
        if self.is_negative() {
            self.not().shr(n).not()
        } else {
            self.shr(n)
        }
    }

    #[inline]
    pub fn not(self) -> Word {
        Word([!self.0[0], !self.0[1], !self.0[2], !self.0[3]])
    }

    #[inline]
    pub fn zip(self, o: Word, f: impl Fn(u64, u64) -> u64) -> Word {
        Word([
            f(self.0[0], o.0[0]),
            f(self.0[1], o.0[1]),
            f(self.0[2], o.0[2]),
            f(self.0[3], o.0[3]),
        ])
    }

    /// Treats the lowest `byte + 1` bytes as a signed number and widens it.
    pub fn sign_extend(self, byte: Word) -> Word {
        match byte.small() {
            Some(b) if b < 31 => {
                let up = 248 - 8 * b as u32;
                self.shl(up).sar(up)
            }
            _ => self,
        }
    }

    /// Keeps only the lowest `n` bytes.
    pub fn low_bytes(self, n: usize) -> Word {
        let mut w = self.0;
        for (i, limb) in w.iter_mut().enumerate() {
            let keep = n.saturating_sub(8 * i);
            if keep < 8 {
                *limb &= (1 << (8 * keep)) - 1;
            }
        }
        Word(w)
    }

    /// Whether this number has a square root modulo an odd prime, found with the Jacobi symbol.
    /// It must be smaller than the prime.
    pub fn is_square(self, prime: Word) -> bool {
        let (mut a, mut n, mut square) = (self, prime, true);
        while !a.is_zero() {
            while a.0[0] & 1 == 0 {
                let zeros = a.0[0].trailing_zeros().min(63);
                a = a.shr(zeros);
                square ^= zeros & 1 == 1 && matches!(n.0[0] & 7, 3 | 5);
            }
            if a.lt(&n) {
                square ^= a.0[0] & n.0[0] & 3 == 3;
                (a, n) = (n, a);
            }
            a = a.sub(n);
        }
        square
    }

    /// One byte, counted from the most significant.
    pub fn byte(self, i: Word) -> u64 {
        match i.small() {
            Some(i) if i < 32 => {
                let at = 31 - i as usize;
                self.0[at / 8] >> (at % 8 * 8) & 0xff
            }
            _ => 0,
        }
    }
}

fn digits(w: &[u64]) -> [u32; 17] {
    let mut d = [0; 17];
    for (i, x) in w.iter().enumerate() {
        d[2 * i] = *x as u32;
        d[2 * i + 1] = (*x >> 32) as u32;
    }
    d
}

fn length(d: &[u32]) -> usize {
    d.iter().rposition(|x| *x != 0).map_or(0, |i| i + 1)
}

fn word(d: &[u32]) -> Word {
    let mut w = [0; 4];
    for i in 0..4 {
        w[i] = d[2 * i] as u64 | (d[2 * i + 1] as u64) << 32;
    }
    Word(w)
}

/// Long division on 32 bit digits (Knuth's algorithm D), which keeps every step inside
/// a native 64 bit division. The divisor must not be zero.
fn divide(n: &[u64; 8], d: Word) -> (Word, Word) {
    let mut u = digits(n);
    let mut v = digits(&d.0);
    let (nl, dl) = (length(&u), length(&v));
    let mut q = [0u32; 17];
    if nl < dl {
        return (Word::ZERO, word(&u));
    }
    if dl == 1 {
        let (by, mut rest) = (v[0] as u64, 0u64);
        for i in (0..nl).rev() {
            let t = rest << 32 | u[i] as u64;
            q[i] = (t / by) as u32;
            rest = t % by;
        }
        return (word(&q), Word::new(rest));
    }
    let shift = v[dl - 1].leading_zeros();
    if shift > 0 {
        for i in (1..dl).rev() {
            v[i] = v[i] << shift | v[i - 1] >> (32 - shift);
        }
        v[0] <<= shift;
        for i in (1..=nl).rev() {
            u[i] = u[i] << shift | u[i - 1] >> (32 - shift);
        }
        u[0] <<= shift;
    }
    let (first, second) = (v[dl - 1] as u64, v[dl - 2] as u64);
    for j in (0..=nl - dl).rev() {
        let top = (u[j + dl] as u64) << 32 | u[j + dl - 1] as u64;
        let (mut guess, mut rest) = (top / first, top % first);
        while guess >> 32 != 0 || guess * second > (rest << 32 | u[j + dl - 2] as u64) {
            guess -= 1;
            rest += first;
            if rest >> 32 != 0 {
                break;
            }
        }
        let (mut carry, mut borrow) = (0u64, 0i64);
        for i in 0..dl {
            let p = guess * v[i] as u64 + carry;
            carry = p >> 32;
            let t = u[i + j] as i64 - borrow - (p as u32) as i64;
            u[i + j] = t as u32;
            borrow = (t < 0) as i64;
        }
        let t = u[j + dl] as i64 - borrow - carry as i64;
        u[j + dl] = t as u32;
        if t < 0 {
            guess -= 1;
            let mut carry = 0u64;
            for i in 0..dl {
                let t = u[i + j] as u64 + v[i] as u64 + carry;
                u[i + j] = t as u32;
                carry = t >> 32;
            }
            u[j + dl] = u[j + dl].wrapping_add(carry as u32);
        }
        q[j] = guess as u32;
    }
    if shift > 0 {
        for i in 0..dl {
            u[i] = u[i] >> shift | u[i + 1] << (32 - shift);
        }
    }
    u[dl..].fill(0);
    (word(&q), word(&u))
}
