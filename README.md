# Verbatim

[![checks](https://github.com/bluebridgehq/verbatim/actions/workflows/checks.yml/badge.svg)](https://github.com/bluebridgehq/verbatim/actions/workflows/checks.yml)

Runs Ethereum apps on Stellar without changing them.

Verbatim is one Stellar contract that executes Ethereum's contract code exactly as Ethereum does. The
original Uniswap runs on it today, on Stellar's test network, trading Stellar's own XLM and test USDC.

## Why

Most smart contracts are written for Ethereum, and Stellar cannot run them. A team that wants its app on
Stellar has to write it again. Curve did that this year:
[its contracts "couldn't just be copied over"](https://news.curve.finance/curve-is-live-on-stellar), so the
exchange was rebuilt from the ground up. Meanwhile MetaMask
[made Stellar a default network](https://en.cryptonomist.ch/2026/10/29/metamask-stellar-integration/) in October
2026. The users can reach Stellar now, but the Ethereum apps they know cannot follow them.

| Who | What they get |
| --- | --- |
| A developer with a working Ethereum app | Deploys the compiled contract they already have, with the tools they already use |
| Someone with MetaMask | Uses an app on Stellar and signs as usual, with no new wallet |
| Someone with a Stellar account | Uses an Ethereum app with their own XLM and USDC, and can take them back out |

## Try it

**Open it now: [verbatim-production-39ff385c.up.railway.app](https://verbatim-production-39ff385c.up.railway.app)**. There is nothing to install,
and no wallet is needed.

To run it yourself you need Node 22.12 or newer. Everything uses Stellar's free test network, and a test account is
made for you. If you only have a minute, `npm install && npm run prove` [checks our main claims](#check-our-claims)
for you.

```sh
npm install
npm start          # then open http://localhost:8790
```

On the page you can:

1. **Replay.** Pick a real Ethereum transaction, or paste the hash of a recent one. It runs again on Stellar, and
   you see both results side by side.
2. **Swap.** Trade test XLM for test USDC and back through the original Uniswap. Sign with MetaMask, or with a
   temporary wallet that the page makes for you.
3. **Bring a contract.** Paste the address of any Ethereum contract. The bytes that created it on Ethereum create it
   on Stellar, the two are compared, and you can use the copy.
4. **Try to cheat it.** Take a payment that somebody really signed, change the amount or send it twice, and see what
   the contract says.
5. **See every result.** We took 1,000 Ethereum transactions at random. 786 came out exactly the same, 171 need an
   earlier one from their block and cannot run alone anywhere, 1 came out different, and 42 were not run. All of
   them are there.

The same things work without a browser:

```sh
npm run replay        # runs a real, recent Ethereum transaction again on Stellar and compares the two
npm run replay all    # does it for the 29 saved in contract/tests/mainnet, which never expire
npm run swap          # trades 10 test XLM for test USDC through the original Uniswap code
npm run bring 0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d    # puts a contract from Ethereum on Stellar, here Bored Ape
```

While the page is running, `node bridge/test/tools.mjs` uses it the way an Ethereum app would, and
`node bridge/test/pages.mjs` checks every page. Give either one the address of the live page to check that instead.
Foundry works through it too: add `--rpc-url https://verbatim-production-39ff385c.up.railway.app/rpc --legacy --gas-price 0`.

## What is real and what is not

Real, and you can check each one:

* **The contract** is live on Stellar's test network. Building this repository gives the same bytes.
* **Uniswap** is the original compiled code from Ethereum, not a copy written for Stellar.
* **XLM and USDC** are Stellar's own test network tokens. Verbatim holds them, and anyone can take theirs back
  out to an ordinary Stellar account.
* **Signatures** are checked by the contract itself. Our server cannot change a transaction or sign one.
* **Replayed transactions** come from Ethereum's main network, and run inside the Stellar contract.
* **The XLM price** comes from Reflector, a price feed on Stellar.

Not real, or helped along by us:

* **The money** is test money and is worth nothing.
* **Fees.** Our server pays the small Stellar fee for visitors, with free test XLM.
* **The pool's price.** On Ethereum, traders keep a pool's price right because they earn from it. Nobody does that
  on a test network, so an account of ours does. When the pool is 1% or more away from Stellar's price feed, it
  trades the difference through the same Uniswap router as everyone else.
* **The temporary wallet** keeps its key in your browser tab. It is only for trying the page.
* **A replay's starting point.** The balances and storage a transaction began with are read from a public Ethereum
  node. The contract runs the code on them, but cannot check that the node told the truth. A replay moves no money.

## Limits

* It has had no independent audit, so it should not hold real money yet.
* Everything has to fit in one Stellar transaction. A Uniswap swap uses about 3% of the computing one may use.
  The largest of our 1,000 that fit, with 2,313,467 gas, used 97%, and 2 did not fit.
* Transactions with blobs or temporary smart accounts (types 3 and 4) are refused. The newest helper contracts,
  for blobs, BLS and Blake2, are missing, and calling one fails safely.
* Stellar puts data away when nobody has paid to keep it. Everything the page uses is paid for until late June 2027,
  and `npm run renew` pays for longer. Data that was put away is not lost, and can be brought back.
* Contracts cannot see old block hashes, because Stellar does not show them. That is why 1 of the 1,000 transactions
  came out different. The random number they can read is predictable, so it must not decide a lottery.
* Whoever issues a Stellar token may be able to freeze it or take it back. That stays true here.
* A replay can differ when an earlier transaction in the same block changed what this one saw. The command says
  so, and checks that Ethereum's own software gives the same answer from the same starting point.

## How it works

1. MetaMask signs an ordinary Ethereum transaction.
2. The server in `bridge` wraps it in a Stellar transaction and pays the fee. Anyone could deliver it instead.
3. The contract works out who signed it, refuses it if it was changed or already used, and runs the Ethereum code
   one instruction at a time, counting gas as Ethereum does.
4. When that code moves USDC or XLM, or reads a price, the contract calls the real Stellar token or price feed.
   To the Ethereum app they look like an ordinary token and an ordinary Chainlink feed.
5. If the code fails, everything it did is undone. If it succeeds, the changes are saved on Stellar.

Nobody holds an owner key. Balances, code and rules cannot be changed by us or anyone else.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has a diagram, what each part does, who has to be trusted for what, and
why we built it this way.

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

[docs/EVIDENCE.md](docs/EVIDENCE.md) lists the transactions on Stellar behind each claim.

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
| `tools` | The commands: replay, bring, swap, prove, renew, keeping the pool's price, and deployment |
| `docs` | How it is built, the evidence, and the result of every random replay |

The bridge remembers only the transactions sent through it, and the live one forgets them when it restarts. They stay
on Stellar. The contract itself checks every signature.
