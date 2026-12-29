#![no_std]
//! Runs Ethereum contracts on Stellar without changing them.
extern crate alloc;

pub mod gas;
pub mod instructions;
pub mod machine;
pub mod precompile;
pub mod tx;
pub mod word;
pub mod world;
