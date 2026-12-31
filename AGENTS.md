# For coding agents

Trueport is a Stellar contract that runs compiled Ethereum contracts unchanged. [README.md](README.md) says what
is real, what is not and what the limits are. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) says which file does what
and why it is built this way.

Trueport was first called Verbatim. The contract's package and the guard's source still use that name, because it is part of
the build: changing it there would no longer match what is on Stellar.

## Run it

Needs Node 22.12 or newer. No keys, accounts or settings are needed: a free test network account is made on first
use and kept in `.account`, which git ignores.

```sh
npm install
npm run prove     # checks the main claims on both live networks, about a minute
npm start         # the page, on http://localhost:8790
```

The contract is live on Stellar's test network as `CB5ARLJBORDXQJV3HFMDXQTJAW7GRW3VZEV6R2BMT4RDLGRWDKEGNZXA`, and
[docs/EVIDENCE.md](docs/EVIDENCE.md) lists its transactions. `deployment.json` has every address the tools use.

The same page is live at https://trueport.up.railway.app. To put it on a host yourself, set `HOST=0.0.0.0`
and, if the host does not choose one, `PORT`. Each visitor is limited by `bridge/limits.mjs`.

`npm run prove` ends with a non zero exit code if any claim is false. Its last check needs the contracts built, and
skips the ones that are not, with a note.

## Test the contract

Needs Rust and Stellar CLI 30.0.1. Build before testing, because some tests load the built contract.

```sh
cd contract
stellar contract build
cargo test
```

`guard` is a second, small contract that lets a Stellar pool ask the Ethereum original before it finishes a trade. Its
tests need `contract` beside it, and nothing built:

```sh
cd guard
cargo test
stellar contract build
comet/build.sh    # fetches Comet's code, adds the guard and builds it
```

`npm run fit 0x…` runs an Ethereum contract's latest transactions on Stellar and reports how much of the limit each one used.
`npm run loans` shows the loans open in the original Liquity. `node tools/liquity.mjs setup` creates Liquity again if `deployment.json`
has no `liquity` in it, which takes a few minutes, and
`node tools/liquity.mjs fund` opens the first loan and fills its pools.
`npm run hunt plain 40` makes 40 random trades on a pool and on its original, and reports where they differ.

## Before changing anything

* The live contracts must match this source byte for byte. A change in `contract/src`, `guard/src` or
  `guard/comet/guard.patch` that changes the build needs a new deployment and new addresses in `deployment.json`, or
  the checks fail.
* Everything runs on Stellar's test network. Never point it at the main network.
* Run `npm run format:check`, `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings`.
