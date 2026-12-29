# Verbatim

Runs Ethereum apps on Stellar without changing them.

Verbatim is one Stellar contract that executes Ethereum's contract code exactly as Ethereum does. The
original Uniswap runs on it today, on Stellar's test network, trading Stellar's own XLM and test USDC.

This is a work in progress. [docs/EVIDENCE.md](docs/EVIDENCE.md) lists what has been done so far, with
links you can check.

## Try it

You need Node 20 or newer. Everything uses Stellar's free test network, and a test account is made for you.

```sh
npm install
npm run replay     # runs a real, recent Ethereum transaction again on Stellar and compares the two
npm run swap       # trades 10 test XLM for test USDC through the original Uniswap code
npm run bridge     # then open http://localhost:8790 and do the same with MetaMask
```

While the bridge is running, `node bridge/test/tools.mjs` uses it the way an Ethereum app would. Foundry
works through it too: add `--rpc-url http://localhost:8790 --legacy --gas-price 0`.

## Test the contract

You need Rust with the `wasm32v1-none` target, and the Stellar CLI.

```sh
cd contract
stellar contract build
cargo test
```

## What is in here

| Folder | What it holds |
| --- | --- |
| `contract` | The Stellar contract and its tests |
| `bridge` | Lets MetaMask and other Ethereum tools talk to the contract. It never holds a user's key |
| `tools` | The replay, the Uniswap setup and swap, and deployment |

The bridge remembers only the transactions sent through it. The contract itself checks every signature.
