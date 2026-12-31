# Trueport

[![checks](https://github.com/bluebridgehq/trueport/actions/workflows/checks.yml/badge.svg)](https://github.com/bluebridgehq/trueport/actions/workflows/checks.yml)

Runs Ethereum apps on Stellar without changing them.

Trueport is one Stellar contract that executes Ethereum's contract code exactly as Ethereum does. There are two ways to use it:

* **Bring your Ethereum app to Stellar as it is.** The original Uniswap runs there today, on Stellar's test network, trading
  Stellar's own XLM and test USDC. So does the original [Liquity](#borrowing-with-liquity), where people lock XLM and borrow dollars.
* **Check an exchange you already rewrote.** With [Trade check](#trade-check), the exchange asks the Ethereum original before it
  finishes a trade. It stops the mistake that cost one on Stellar $717,519 in August. It works for exchanges built like Balancer today.

To see it for yourself:

* **Use it:** [trueport.up.railway.app](https://trueport.up.railway.app). Nothing to
  install, and no wallet needed.
* **The contract on Stellar:** [`CB5ARLJBORDXQJV3HFMDXQTJAW7GRW3VZEV6R2BMT4RDLGRWDKEGNZXA`](https://stellar.expert/explorer/testnet/contract/CB5ARLJBORDXQJV3HFMDXQTJAW7GRW3VZEV6R2BMT4RDLGRWDKEGNZXA)
* **Check it yourself:** `npm install && npm run prove` tests [our main claims](#check-our-claims) on both live networks, in
  about a minute.

| What happened on Stellar | Transaction |
| --- | --- |
| Uniswap's original router was created. Its code is the same as on Ethereum, apart from the two addresses it points at | [42fd4dc1](https://stellar.expert/explorer/testnet/tx/42fd4dc1d014f893ebf99f8fa9fd9bc6ba40640bf1c0fd375a9b1f5c4f6f5623) |
| 10 XLM were traded for USDC through it, signed with an Ethereum key | [64e5eb10](https://stellar.expert/explorer/testnet/tx/64e5eb1024b9f9bee02c4fe8f17e937452ea77e7ba3d0b0c26fa484a437cf1bf) |
| USDC from a trade went out to an ordinary Stellar account | [964d5cf5](https://stellar.expert/explorer/testnet/tx/964d5cf5b65950cc01f99f5838a6a2751a0e3b758a83b985ccee060eb2babd4e) |
| 30,500 XLM were locked in the original Liquity to borrow 1,800 dollars, signed with an Ethereum key | [3c156a1d](https://stellar.expert/explorer/testnet/tx/3c156a1db730d0aab32d90aa7118df0b6108b551b8961302717398a969a536db) |
| Bored Ape's contract was created, and its code is identical to Ethereum's | [5a7c77a8](https://stellar.expert/explorer/testnet/tx/5a7c77a8df23570e5277428f2926fce291da6372f25af7df194d50f16f2fc482) |
| [A real Ethereum transaction](https://etherscan.io/tx/0x415f8ccf4a33fcf8fa8bf35f7ec41f5f8d7f61d37af8e375ba9eecfe14ef924b) of 1,862,019 gas ran again, with the same result, gas and events | [509b4d99](https://stellar.expert/explorer/testnet/tx/509b4d99ddf835f4c594fe550f71f42d6e05759f3c52d15fa557fc53426da990) |
| The trick that cost a Stellar exchange $717,519 in August was tried on the same code, and [our guard](#trade-check) cancelled it | [d47d77b7](https://stellar.expert/explorer/testnet/tx/d47d77b7cafbe9705fad995b4f94f25aa2c801f54c5765c9941f2a28f9aad85d) |

[docs/EVIDENCE.md](docs/EVIDENCE.md) has the rest.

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
| A Stellar team that already rewrote an Ethereum exchange | Has every trade checked against the original before it finishes |

A team does not have to decide anything first. `npm run bring` and the address of its contract put a copy on the test
network, so it can see how its app behaves on Stellar before paying for a rewrite.

## Borrowing with Liquity

[Liquity](https://www.liquity.org) lets people borrow dollars without selling their coins. It has run on Ethereum since 2021, and its
code can never be changed. It is 17 contracts that depend on each other, much more than Uniswap, so it is a good test of
whether an app really can move as it is. All 17 are on Stellar now, with the same code as on Ethereum.

What we did there, on [the page](https://trueport.up.railway.app/borrow) and with our own test wallets:

* **Borrow and pay back.** You lock test XLM, get 1,800 LUSD, and pay it back whenever you like. Liquity keeps a fee of 9, so the page
  buys the missing 9 through the original Uniswap. Two Ethereum apps work together there, as they do at home.
* **A loan that failed.** Liquity wants the XLM to be worth at least 110% of the debt. We opened a loan at 110.04%, the real XLM price
  fell a little, and [closing it](https://stellar.expert/explorer/testnet/tx/575cfd126e578dc3b01b94dd26aa4a13c57150ffee19d6f47c30fa35f41ee20f) worked as its authors
  planned: the safety pool paid the debt and got the XLM.
* **Is it too big?** No. Opening, paying back and closing a loan each used between 8% and 13% of what one Stellar transaction may do.

We added one small contract, [PriceRounds.sol](tools/liquity/PriceRounds.sol). Liquity compares each price with the one before it, and
Stellar's feed gives Trueport only the newest, so ours remembers the last two. We have no link with Liquity's authors.
Everything that happened is in [the evidence](docs/EVIDENCE.md#the-original-liquity).

## Trade check

Rewriting an app can add mistakes that the original never had. Comet is an exchange on Stellar, rewritten from
Balancer on Ethereum. In August 2026 it [lost $717,519](https://olympix.security/exploits/cometdexs-718k-loss-and-how-olympix-would-have-prevented-it):
someone traded a token for itself, and Comet's code wrote the pool's balance down wrong. Balancer's code gets that right.

Balancer's original runs on Stellar now, inside Trueport, so a pool can ask it. `guard` is a small Stellar contract that
a pool calls at the end of a trade. It has the original make the same trade from the same starting point. If the
amounts or the books come out different, the whole trade is cancelled.

We put Comet's August code on the test network twice, once with the guard, and once more as its authors fixed it. Then
we made the same 250 random trades on all three, picked without any hint about the mistake:

| | August 2026 | August 2026, with the guard | After the fix |
| --- | --- | --- | --- |
| Same as the original | 119 | 119 | 119 |
| Left the books wrong | 129 | 0 | 0 |
| Cancelled by the guard | | 129 | 0 |
| Refused by the pool itself | 2 | 2 | 131 |

So the guard stopped every wrong trade, and none of the good ones. Try it on
[the page](https://trueport.up.railway.app/check), or run `npm run hunt` for trades of your own.

* **What a pool adds:** one file, and one call in each of its two swap functions. [guard/comet](guard/comet) has the
  whole change for Comet.
* **What it costs:** a guarded trade uses 4% to 7% of what one Stellar transaction may do, instead of about 1%.
* **Who can switch it off:** nobody. The guard has no owner, and a pool can only be given its guard once.
* **What it does not cover:** people adding or taking out money, mistakes that the original has too, and pools whose
  team has not added it. It knows Balancer's pools so far. Another kind of app needs its own few lines, like
  `guard/SecondOpinion.sol`.

## Will my app fit?

Everything an app does in one go has to fit in one Stellar transaction, which has a limit on computing. An ordinary
Uniswap swap uses about 4% of it. To find out about your own contract, paste its address on
[this page](https://trueport.up.railway.app/fit), or run `npm run fit` with the address. It takes the contract's latest real
transactions, runs them again on Stellar and tells you how much of the limit each one used.

We did that for the 50 contracts that did the most work on Ethereum in one day, with up to 10 random transactions of each.
For 43 of the 50, nothing was too big. These are 12 of them, with the share of the limit their transactions used:

| Contract | Ran | Typical | Highest | Too big |
| --- | --- | --- | --- | --- |
| USDC, a dollar token | 10 of 10 | 1.6% | 1.7% | 0 |
| Uniswap v2 router | 8 of 10 | 3.5% | 3.6% | 0 |
| Uniswap v4 positions | 10 of 10 | 6.0% | 31.6% | 0 |
| MetaMask Swap | 4 of 10 | 8.7% | 9.0% | 0 |
| 1inch | 9 of 10 | 1.4% | 19.3% | 0 |
| Aave v3, lending | 10 of 10 | 10.2% | 13.9% | 0 |
| OpenSea Seaport | 9 of 10 | 2.4% | 27.4% | 1 |
| EntryPoint 0.7, smart wallets | 7 of 10 | 9.5% | 24.8% | 0 |
| LI.FI, moves tokens between networks | 9 of 10 | 6.4% | 20.4% | 0 |
| KyberSwap | 10 of 10 | 18.1% | 60.7% | 0 |
| ParaSwap | 9 of 10 | 11.7% | 20.2% | 1 |
| Uniswap Universal Router | 8 of 10 | 9.5% | 11.5% | 2 |

Six had at least one that was too big, 7 of the 479 in all, and one was not called while we tested. All 7 used more than
780,000 gas. A row where fewer ran than we tried has some that need an earlier transaction or are of a kind that does not
work yet. [All 50, and how we picked them](docs/EVIDENCE.md#the-50-contracts-that-did-the-most-work).

For transactions of every kind, we measured the 555 contract transactions that ran out of
[1,000 taken from Ethereum at random](docs/EVIDENCE.md#1000-transactions-at-random):

| Gas used on Ethereum | Transactions | Share of the limit, typical | Share of the limit, highest |
| --- | --- | --- | --- |
| Under 60,000 | 272 | 1.4% | 2.2% |
| 60,000 to 150,000 | 192 | 2.0% | 12.9% |
| 150,000 to 300,000 | 65 | 7.3% | 20.4% |
| 300,000 to 600,000 | 20 | 13.3% | 58.1% |
| Over 600,000 | 6 | 56.7% | 97.1% |

* **Fits easily:** 520 of the 555 used less than a tenth of the limit.
* **Test it first:** anything over 600,000 gas. Some fit and some will not.
* **Does not fit:** 2 of the 1,000 were too big. They used 2.9 and 6.4 million gas.
* **Creating a contract** also has to fit. Uniswap's router, 21,943 bytes where Ethereum allows 24,576, used 3.4%.

The rest of what does not work yet is under [Limits](#limits).

## Try it

The [live page](https://trueport.up.railway.app) is the quickest way. To run it yourself you need Node
22.12 or newer. Everything uses Stellar's free test network, and a test account is made for you.

```sh
npm install
npm start          # then open http://localhost:8790
```

On the page you can:

1. **Replay.** Pick a real Ethereum transaction, or paste the hash of a recent one. It runs again on Stellar, and
   you see both results side by side.
2. **Swap.** Trade test XLM for test USDC and back through the original Uniswap. Sign with MetaMask, or with a
   temporary wallet that the page makes for you.
3. **Borrow.** Lock test XLM in the original Liquity, borrow dollars, and pay them back.
4. **Bring a contract.** Paste the address of any Ethereum contract. The bytes that created it on Ethereum create it
   on Stellar, the two are compared, and you can use the copy.
5. **Try to cheat it.** Take a payment that somebody really signed, change the amount or send it twice, and see what
   the contract says.
6. **Trade check.** Try the trick from August on the pool that has the guard and on the one that does not.
7. **See every result.** We took 1,000 Ethereum transactions at random. 786 came out exactly the same, 171 need an
   earlier one from their block and cannot run alone anywhere, 1 came out different, and 42 were not run. All of
   them are there.

The same things work without a browser:

```sh
npm run replay        # runs a real, recent Ethereum transaction again on Stellar and compares the two
npm run replay all    # does it for the 29 saved in contract/tests/mainnet, which never expire
npm run swap          # trades 10 test XLM for test USDC through the original Uniswap code
npm run bring 0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d    # puts a contract from Ethereum on Stellar, here Bored Ape
npm run fit 0x7a250d5630b4cf539739df2c5dacb4c659f2488d      # runs a contract's latest transactions on Stellar and says how much
                      # of the limit each one used, here Uniswap's router
npm run loans         # shows the loans that are open in the original Liquity
npm run hunt          # makes random trades on Comet's August code and on Balancer's original, and finds the mistake
```

While the page is running, `node bridge/test/tools.mjs` uses it the way an Ethereum app would, and
`node bridge/test/pages.mjs` checks every page. Give either one the address of the live page to check that instead.
Foundry works through it too: add `--rpc-url https://trueport.up.railway.app/rpc --legacy --gas-price 0`.

## What is real and what is not

Real, and you can check each one:

* **The contract** is live on Stellar's test network. Building this repository gives the same bytes.
* **Uniswap** is the original compiled code from Ethereum, not a copy written for Stellar.
* **Liquity** is the original compiled code too, all 17 contracts of it.
* **XLM and USDC** are Stellar's own test network tokens. Trueport holds them, and anyone can take theirs back
  out to an ordinary Stellar account.
* **Signatures** are checked by the contract itself. Our server cannot change a transaction or sign one.
* **Replayed transactions** come from Ethereum's main network, and run inside the Stellar contract.
* **The XLM price** comes from Reflector, a price feed on Stellar.
* **Comet's August code** is byte for byte what ran on Stellar's main network. The pools that use it here are ours, on
  the test network.

Not real, or helped along by us:

* **The money** is test money and is worth nothing.
* **Fees.** Our server pays the small Stellar fee for visitors, with free test XLM.
* **The pool's price.** On Ethereum, traders keep a pool's price right because they earn from it. Nobody does that
  on a test network, so an account of ours does. When the pool is 1% or more away from Stellar's price feed, it
  trades the difference through the same Uniswap router as everyone else.
* **LUSD**, the dollar you borrow, is made by our copy of Liquity. It has nothing to do with the real LUSD on Ethereum.
* **Our own loan.** Liquity stops new small loans when all loans together are not covered well enough. A large, safe loan of ours is
  there to prevent that. We also filled the safety pool, and the Uniswap pool where people buy LUSD.
* **The temporary wallet** keeps its key in your browser tab. It is only for trying the page.
* **Comet does not use the guard.** We added it to a copy of their code to show that it works.
* **A replay's starting point.** The balances and storage a transaction began with are read from a public Ethereum
  node. The contract runs the code on them, but cannot check that the node told the truth. A replay moves no money.

## Limits

* In Liquity, swapping LUSD back for XLM directly is closed until 12 January 2027. Its own code keeps that shut for the first 14 days.
* It has had no independent audit, so it should not hold real money yet.
* MetaMask may show a "Malicious site" warning on the live page. Its checker answered "block" for every address we tried on
  free hosts such as `up.railway.app`, even ones that do not exist, and gave no warning for ordinary domains. Use an
  account with no real money in it, or the temporary wallet.
* Everything has to fit in one Stellar transaction. [Will my app fit?](#will-my-app-fit) has the numbers.
* Transactions with blobs or temporary smart accounts (types 3 and 4) are refused. The newest helper contracts,
  for blobs, BLS and Blake2, are missing, and calling one fails safely.
* Stellar puts data away when nobody has paid to keep it. Everything the page uses is paid for until late June 2027,
  and `npm run renew` pays for longer. Data that was put away is not lost, and can be brought back.
* Contracts cannot see old block hashes, because Stellar does not show them. That is why 1 of the 1,000 random
  transactions, and 1 of the 479 from popular contracts, came out different. The random number contracts can read is
  predictable, so it must not decide a lottery.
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

It takes about a minute and asks both networks directly, so you do not have to trust our word or our saved
results. It fails if one of these is not true:

1. The Uniswap contracts on Stellar hold the same code as the ones on Ethereum.
2. So do the 17 Liquity contracts. A brand new Ethereum key can borrow from them, pay back, and get its XLM out.
3. Real Ethereum transactions give the same result, gas and events on Stellar. It takes three saved ones at
   random, and one from the last minute.
4. A brand new Ethereum key can sign a swap, a copy with a changed amount is refused, the same swap is refused
   the second time, and the USDC it buys can leave to an ordinary Stellar account.
5. An Ethereum app reads the same price that Stellar's own price feed gives.
6. Balancer's factory, which holds the original pool, is the same on both networks. Of 24 new random trades, the guard
   lets no wrong one through, and it cancels the trick from August.
7. The contracts on Stellar are the code in this repository, byte for byte. This one needs them built first, as below,
   and says so if they are not.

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

The tests include 628 of the Ethereum project's own cases and 29 real Ethereum transactions. The guard has its own, which
run it against the real Balancer code:

```sh
cd guard
stellar contract build
cargo test
comet/build.sh        # builds Comet's pool with the guard in it
```

GitHub runs all of this, and `npm run prove`, on every push.

## What is in here

| Folder | What it holds |
| --- | --- |
| `contract` | The Stellar contract and its tests |
| `guard` | The contract that checks a pool's trades, its tests, and the change that adds it to Comet |
| `web` | The page. It is plain HTML, CSS and JavaScript, with nothing to build |
| `bridge` | Serves the page, and lets MetaMask and other Ethereum tools talk to the contract. It never holds a user's key |
| `tools` | The commands: replay, bring, swap, borrow, hunt, prove, renew, keeping the pool's price, and deployment |
| `docs` | How it is built, the evidence, and the result of every random replay |

The bridge remembers only the transactions sent through it, and the live one forgets them when it restarts. They stay
on Stellar. The contract itself checks every signature.
