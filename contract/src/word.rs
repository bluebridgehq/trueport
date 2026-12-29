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
    pub fn is_zero(&self) -> bool {
        self.0[0] | self.0[1] | self.0[2] | self.0[3] == 0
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

    pub fn bits(&self) -> u32 {
        for i in (0..4).rev() {
            if self.0[i] != 0 {
                return 64 * i as u32 + 64 - self.0[i].leading_zeros();
            }
        }
        0
    }
}
