# Verbatim

[![checks](https://github.com/bluebridgehq/verbatim/actions/workflows/checks.yml/badge.svg)](https://github.com/bluebridgehq/verbatim/actions/workflows/checks.yml)

Runs Ethereum apps on Stellar without changing them.

Verbatim is one Stellar contract that executes Ethereum's contract code exactly as Ethereum does. The
original Uniswap runs on it today, on Stellar's test network, trading Stellar's own XLM and test USDC.

This is a work in progress. [docs/EVIDENCE.md](docs/EVIDENCE.md) lists what has been done so far, with
links you can check.

## Try it

You need Node 22.12 or newer. Everything uses Stellar's free test network, and a test account is made for you.

```sh
npm install
npm start          # then open http://localhost:8790
```

The page shows how it works, swaps test XLM for test USDC and back through the original Uniswap, and runs real
Ethereum transactions again on Stellar. You can sign with MetaMask, or with a temporary wallet that the page
makes for you.

On Ethereum, traders keep a pool's price right because they earn from it. Nobody does that on a test network, so
the server does: when the pool is 1% or more away from Stellar's price feed, an account of ours trades the
difference through the same Uniswap router as everyone else.

The same things work without a browser:

```sh
npm run replay        # runs a real, recent Ethereum transaction again on Stellar and compares the two
npm run replay all    # does it for the 29 saved in contract/tests/mainnet, which never expire
npm run swap          # trades 10 test XLM for test USDC through the original Uniswap code
```

While the page is running, `node bridge/test/tools.mjs` uses it the way an Ethereum app would. Foundry
works through it too: add `--rpc-url http://localhost:8790/rpc --legacy --gas-price 0`.

## Check our claims

```sh
npm install
npm run prove
```

It takes about half a minute and asks both networks directly, so you do not have to trust our word or our saved
results. It fails if one of these is not true:

1. The Uniswap contracts on Stellar hold the same code as the ones on Ethereum.
2. Real Ethereum transactions give the same result, gas and events on Stellar. It takes three saved ones at
   random, and one from the last minute.
3. A brand new Ethereum key can sign a swap, a copy with a changed amount is refused, the same swap is refused
   the second time, and the USDC it buys can leave to an ordinary Stellar account.
4. An Ethereum app reads the same price that Stellar's own price feed gives.
5. The contract on Stellar is the code in this repository, byte for byte. This one needs the contract built
   first, as below, and says so if it is not.

## Test the contract

You need [Rust](https://rustup.rs) and the
[Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli), version 30.0.1. The right Rust version
installs itself.

```sh
cd contract
stellar contract build
cargo test
```

The tests include 628 of the Ethereum project's own cases and 29 real Ethereum transactions. GitHub runs all of
this, and `npm run prove`, on every push.

## What is in here

| Folder | What it holds |
| --- | --- |
| `contract` | The Stellar contract and its tests |
| `web` | The page. It is plain HTML, CSS and JavaScript, with nothing to build |
| `bridge` | Serves the page, and lets MetaMask and other Ethereum tools talk to the contract. It never holds a user's key |
| `tools` | The replay, the Uniswap setup and swap, keeping the pool's price, and deployment |

The bridge remembers only the transactions sent through it. The contract itself checks every signature.

The fonts in `web/fonts` are Funnel Display and Funnel Sans, under the SIL Open Font License.
