# How Trueport is built

An Ethereum contract is a list of small instructions, such as "add these two numbers" or "write this down".
Trueport is one Stellar contract that reads those instructions and does what each one says, in the way Ethereum
does it. That is why the original Uniswap runs here without being changed.

## The parts

```mermaid
flowchart TD
  wallet["MetaMask, or any Ethereum tool"]
  account["A Stellar account"]
  bridge["Our server: passes messages on and pays the Stellar fee"]
  subgraph stellar["Stellar's test network"]
    subgraph trueport["The Trueport contract"]
      check["Checks who signed"]
      machine["Runs the Ethereum code"]
      state["Balances, code and storage"]
      edge["The doors to Stellar"]
      check --> machine
      machine <--> state
      machine <--> edge
    end
    tokens["XLM and USDC"]
    prices["Reflector price feed"]
  end
  wallet -- "signed Ethereum transaction" --> bridge
  bridge --> check
  account -- "ordinary Stellar call" --> machine
  edge --> tokens
  edge --> prices
```

| Part | Where | What it does |
| --- | --- | --- |
| The contract | `contract/src` | Holds the money and makes every decision |
| The server | `bridge` | Speaks Ethereum's language to wallets, passes signed transactions on, serves the page |
| The guard | `guard` | Lets a Stellar pool ask the Ethereum original before it finishes a trade |
| The page | `web` | Plain HTML, CSS and JavaScript, with nothing to build |
| The commands | `tools` | Replay, bring a contract, swap, set up Liquity, deploy, and prove our claims |

Inside the contract, each file has one job:

| File | Its job |
| --- | --- |
| `lib.rs` | The functions that can be called from outside |
| `tx.rs` | Reads a signed Ethereum transaction and works out who signed it |
| `machine.rs` | Runs whole transactions, calls between contracts, and the creation of new ones |
| `instructions.rs` | Every single Ethereum instruction |
| `gas.rs` | What the work costs in Ethereum's gas |
| `word.rs` | Arithmetic with Ethereum's very large numbers |
| `precompile.rs` | Ethereum's built in helpers, such as signature checks and hashes |
| `world.rs` | Accounts, code and storage, and undoing them when something fails |
| `stellar.rs` | The doors to XLM, Stellar tokens and price feeds |

## What happens to one swap

1. **You sign.** MetaMask signs an ordinary Ethereum transaction for network 7835527, which is STELLAR on a phone
   keypad. A signature for this network is worth nothing on Ethereum, and the reverse.
2. **The server delivers it.** It puts the signed bytes, untouched, inside a Stellar transaction and pays the fee.
   Anybody else could deliver them instead.
3. **The contract checks it.** It works out the signer from the signature. If one digit was changed, the signature
   points to somebody else, who has no money here. Each transaction also has a number that is crossed off, so none
   can be used twice.
4. **The code runs.** The contract reads Uniswap's own bytes from storage and follows them one at a time. Every
   change is written in a list first, and nothing is saved yet.
5. **It ends in one of two ways.** If Uniswap says no, the list is used to undo all of it. If it says yes, the
   changes are saved, the events are published as Stellar events, and any money that is leaving is sent.

All of this is one Stellar transaction, so it can never stop halfway.

## Where things are kept

Everything is in the contract's own storage on Stellar.

| What | Kept under |
| --- | --- |
| Balance, transaction number and code hash | The Ethereum address |
| A contract's code | Its hash, so the same code is only kept once |
| One value in a contract's storage | The contract's address and Ethereum's key for that value |

Only what changed is written back. Along with each contract's code we keep a map of the places it may jump to, so
that is worked out once and not on every call.

Some contracts write the time they were created into their own code. Then the hash is different every second, and
Stellar only lets a transaction touch entries that were listed before it was sent. So `tools/clock.mjs` compares two
trial runs one block apart, finds the numbers that moved, and lists the hashes for the next 20 seconds. This is done
by whoever delivers the transaction, and the contract needs no exception for it.

Stellar puts data away when nobody has paid to keep it, on the test network after 7 days. It is not lost: the next
transaction that needs it can bring it back. Anyone may pay to keep any of it for longer, and `npm run renew` does
that for everything the page and the checks use.

## The doors to Stellar

An Ethereum app only knows Ethereum's way of doing things. So three kinds of address behave like something it
already knows, and pass the question on to Stellar.

| The app sees | What is behind it |
| --- | --- |
| The network's own coin, where Ethereum has ether | XLM |
| An ordinary token (ERC-20) | Any Stellar token, such as USDC |
| An ordinary Chainlink price feed | Any Stellar price feed that follows the SEP-40 standard |

* **Coming in.** `deposit` moves real XLM or tokens to the contract and gives an Ethereum address the same amount.
  Only what really arrived counts, because some tokens keep a cut.
* **Going out.** The app or the person calls `withdraw` with a Stellar address, and the contract sends the real
  token there at the end of the transaction.
* **Nobody approves a listing.** The address of a token or feed is worked out from what it points to, so it is
  always the same and cannot be swapped for another.
* **It can't be faked.** These addresses hold a short note that starts with a byte Ethereum forbids for new
  contracts. No contract can create one, or borrow one to be paid for balances it made up.

## Two ways in

| | With an Ethereum key | With a Stellar account |
| --- | --- | --- |
| Function | `execute` | `call` |
| Who agrees | The contract checks the Ethereum signature | Stellar checks its own signature |
| Acts as | The key's own Ethereum address | An Ethereum address worked out from the Stellar one |

There is no third way. The contract has no owner, no admin function and no way to upgrade it, so nobody can change
the rules or move someone else's money. That includes us.

## Running a past Ethereum transaction again

`replay` is how we check ourselves against the real Ethereum.

1. The command reads a finished transaction from Ethereum, along with the balances and storage it started from.
2. It hands them to the live contract, which runs the code on exactly that. If the code reads something we did not
   bring, the contract says what is missing, and the command fetches it and tries again.
3. We compare four things with Ethereum's own record: whether it worked, the gas, the number of events, and a hash
   of everything in those events.

A replay moves no money and changes no balance. The starting point comes from a public Ethereum node, and the
contract cannot check that the node told the truth.

Some transactions only work after an earlier one in the same block. For those we ask Ethereum's own software to run
it alone from the same starting point, and check that it gives the same answer as Stellar.

## A larger app: Liquity

Uniswap is three contracts and a pool. Liquity is 17 that call each other all the time, which makes it a better test. Opening a
loan runs code in seven of them, in a single Stellar transaction.

* **How it got here.** `tools/liquity.mjs` takes the bytes that created each contract on Ethereum, changes only the addresses given at
  creation, sends them in the same order, and joins the contracts up. After that they have no owner.
* **Where the price comes from.** Liquity reads a Chainlink feed and compares the newest price with the one before. The door to
  Reflector gives only the newest. So `PriceRounds.sol` stands between them and remembers the last two it was shown. Anyone may
  show it the newest, and our server does so every hour. Liquity stops trusting a feed that jumps more than 50% between two prices.
* **Its backup feed.** On Ethereum that is Tellor, and here nobody feeds it. Liquity sees that it gives nothing and uses the main one.
* **How loans stay in order.** Liquity keeps them sorted by how safe they are. Whoever opens a loan may say where it belongs, so that
  the contract does not have to search. The page asks for that place first, for free.
* **The missing 9 dollars.** A borrower gets 1,800 and owes 1,809, so somebody has to sell them 9. A Uniswap pool with LUSD
  and USDC does that, and the page goes through it when you pay back.

## Trade check for Stellar pools

Some Stellar apps were rewritten from Ethereum ones. The original can now run beside the copy, in the same transaction,
so the copy can be checked against it on every trade. We built this for pools rewritten from Balancer's.

```mermaid
sequenceDiagram
  participant T as Trader
  participant P as Stellar pool
  participant G as Guard
  participant V as Trueport
  participant B as Balancer's original pool
  T->>P: swap
  P->>P: makes the trade and writes its books
  P->>G: what I had, what was asked, what my books say now
  G->>V: view, as a trial run that saves nothing
  V->>B: the same starting point, the same trade
  B-->>G: the amount, and both books afterwards
  G-->>P: fine, or an error that cancels everything
```

1. **The pool describes its trade:** for both tokens the weight, the amount, and its books before and after.
2. **The guard asks the original.** Inside Trueport, `SecondOpinion.sol` owns a pool made by Balancer's own factory. It
   sets that pool to the same starting point, makes the same trade there, and hands back the numbers.
3. **The guard compares** the other amount and both books. They may differ in the last digits, because the two count in
   different units. More than that is an error, and on Stellar an error undoes the whole transaction.

The original only ever runs as a preview, so nobody can leave it in a bad state for the next person. The guard writes
nothing, has no owner, and does not need to know a pool beforehand. A pool that lies to it only harms itself.

A guarded trade uses 4% to 7% of what one Stellar transaction may do. Without the guard it is about 1%.

`tools/hunt.mjs` asks the same question from outside. It makes random trades on any of our three pools and on the
original, without sending anything, and lists where they part. That is how a team can look for such a mistake before
anyone else does.

It covers trades in both directions, and not deposits or withdrawals. A mistake that the original has too will pass.

## Who has to be trusted

| | Can it move your money? | What it can do |
| --- | --- | --- |
| Our server | No | Refuse to pass something on, or show you something untrue. You can run your own, or ask Stellar directly |
| Us | No | Nothing more than anyone else |
| Whoever issues a token | They may be able to freeze it or take it back | The same as everywhere on Stellar |
| The price feed | No | Give an app a wrong price |
| The guard | No | Refuse a trade. It holds no money, and nobody can change it |
| The Ethereum app | Only what you allow it | The same as on Ethereum |
| This contract's code | It holds everything, so a mistake in it could | It has had no independent audit. Test money only |

## Choices we made

* **Follow the code, don't translate it.** Turning Ethereum code into Stellar code might run faster, but every
  mistake in the translation would be a new way to lose money. Here, the code that people already checked on
  Ethereum is the code that runs.
* **Count gas as Ethereum does.** Apps look at how much gas is left and choose what to do. Another count could
  change what they do. Our server asks no gas price, and the real cost is Stellar's fee.
* **One contract for all apps.** On Ethereum, apps call each other all the time in one transaction. Here they can
  too, because they live in the same contract.
* **Ask at the end of a trade, not at the start.** Then the question is what the pool really wrote down, not what it
  meant to do. August's mistake was in the writing down.
* **No owner key.** The cost is that a mistake can't be repaired in place. It would take a new contract, and people
  would have to move.

## Limits

* One Ethereum transaction has to fit in one Stellar transaction. A swap uses about 4% of the computing that is
  allowed.
* Contracts can call each other 64 levels deep. Ethereum allows 1,024.
* Transactions with blobs or temporary smart accounts are refused, and the newest helpers (blobs, BLS and Blake2)
  are missing.
* Contracts cannot see old block hashes, and the random number they can read is predictable.
* The server only remembers the transactions that went through it.

## How we know it works

| Check | Command |
| --- | --- |
| 628 of Ethereum's own test cases, 29 saved real transactions, and attacks on the money | `cargo test`, in `contract` |
| Seven tests of the guard, with the real Balancer code | `cargo test`, in `guard` |
| Our main claims, on both live networks | `npm run prove` |
| Whether a pool and its original agree on random trades | `npm run hunt` |
| Any Ethereum transaction from the last few minutes | `npm run replay` |
| Whether a contract is the same on both networks | `npm run bring` |

GitHub runs the first three on every push. [EVIDENCE.md](EVIDENCE.md) has the transactions on Stellar behind each
claim, and [replays.csv](replays.csv) has the result of every random transaction we replayed.
