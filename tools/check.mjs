// Tries trades on a Stellar pool and on the Ethereum original it was rewritten from, and compares them.
import { Account, Contract, TransactionBuilder, Networks, StrKey, rpc, scValToNative } from '@stellar/stellar-sdk'
import { Interface } from 'ethers'
import { ask, askContract, bytes, hex, live, maybe, number, server, touched, who, word } from './stellar.mjs'

/// Balancer's factory on Ethereum, which holds the pool's code and creates pools from it.
export const FACTORY = '0x9424B1412450D0f8Fc2255FAf6046b98213B76Bd'
/// The code that Comet's pools ran when they were robbed. It is still on Stellar's real network.
export const AUGUST = '8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36'
const NOBODY = '0x' + '0'.repeat(40)
const MOST = 2n ** 127n - 1n
const second = new Interface([
  'function trade((uint256 balance, uint256 weight) sold, (uint256 balance, uint256 weight) bought, bool same, bool exactOut, uint256 amount, uint256 fee) returns (uint256 other, uint256 soldAfter, uint256 boughtAfter)',
])

/// What Comet means by the errors a trade can run into.
const LIMITS = { 17: 'it is more than a third of what the pool holds', 21: 'it is more than a third of what the pool holds' }
/// The guard's own errors.
const OBJECTIONS = {
  1: 'the trade makes no sense',
  2: 'the original would not have made this trade',
  3: 'the original would have paid a different amount',
  4: "the original's books would say something else",
}

// Several contracts take part, and each numbers its own errors, so it matters which one failed.
function failedIn({ event }, contract) {
  const from = event.contractId && StrKey.encodeContract(event.contractId.value ?? event.contractId)
  return from === contract && scValToNative(event.body.value.topics[0]) === 'error'
}

const named = (r) => ({ balance: r.balance, weight: r.weight, scale: r.scalar })
const isBooks = (c) => c?.data.type === 'contractData' && scValToNative(c.data.contractData.key)?.[0] === 'AllRecordData'
const books = (entry) => Object.fromEntries(Object.entries(scValToNative(entry.data.contractData.val)).map(([token, r]) => [token, named(r)]))

/// Tries a trade without making it. Gives the amounts, and what the pool's books say before and after.
export async function attempt(pool, { sold, bought, amount, exactOut = false }) {
  const [a, b, n] = [who(sold), who(bought), number(amount, 'i128')]
  const [most, least] = [number(MOST, 'i128'), number(0n, 'i128')]
  const trader = live.guard.trader
  const operation = exactOut
    ? new Contract(pool).call('swap_exact_amount_out', a, most, b, n, most, who(trader))
    : new Contract(pool).call('swap_exact_amount_in', a, n, b, least, most, who(trader))
  const tx = new TransactionBuilder(new Account(trader, '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(120)
    .build()
  const s = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(s)) {
    const code = Number(/Error\(Contract, #(\d+)\)/.exec(s.error)?.[1] ?? 0)
    const objected = (s.events ?? []).some((e) => failedIn(e, live.guard.contract))
    return { ok: false, code, objected, why: (objected ? OBJECTIONS : LIMITS)[code] ?? 'the pool refused it', detail: s.error }
  }
  const { before, after } = s.stateChanges.find((c) => isBooks(c.before) && isBooks(c.after))
  const [other] = scValToNative(s.result.retval)
  return {
    ok: true,
    paid: exactOut ? other : amount,
    got: exactOut ? amount : other,
    before: books(before),
    after: books(after),
    cpu: Number(s.transactionData.build().resources.instructions),
    keys: touched(s),
  }
}

/// Makes the same trade on Balancer's original, starting from the same books.
export async function original(before, fee, { sold, bought, amount, exactOut = false }) {
  const [a, b] = [before[sold], before[bought]]
  const side = (r) => ({ balance: r.balance * r.scale, weight: r.weight * 5_000_000_000_000n })
  const data = second.encodeFunctionData('trade', [side(a), side(b), sold === bought, exactOut, amount * (exactOut ? b : a).scale, fee * 100_000_000_000n])
  const r = await ask('view', bytes(NOBODY), maybe(live.guard.original), word(0), bytes(data))
  if (!r.ok) return { ok: false }
  const [other, soldAfter, boughtAfter] = second.decodeFunctionResult('trade', hex(r.output))
  return {
    ok: true,
    paid: exactOut ? other / a.scale : amount,
    got: exactOut ? amount : other / b.scale,
    after: { [sold]: soldAfter / a.scale, [bought]: boughtAfter / b.scale },
  }
}

/// How the two differ, in the tokens' smallest units.
export function difference(pool, there, { sold, bought }) {
  const size = (n) => (n < 0n ? -n : n)
  const amounts = [size(pool.paid - there.paid), size(pool.got - there.got)]
  const books = [sold, bought].map((t) => size(pool.after[t].balance - there.after[t]))
  const slack = (t) => 2n + pool.before[t].balance / 1_000_000_000n
  const same = amounts[0] <= slack(sold) && amounts[1] <= slack(bought) && books[0] <= slack(sold) && books[1] <= slack(bought)
  return { same, amounts, books, most: [...amounts, ...books].reduce((a, b) => (a > b ? a : b)) }
}

export const poolFee = (pool) => askContract(pool, 'get_swap_fee')
export const poolTokens = (pool) => askContract(pool, 'get_tokens')
/// What a pool says it has of each token.
export const poolBooks = async (pool, tokens) =>
  Object.fromEntries(await Promise.all(tokens.map(async (t) => [t, await askContract(pool, 'get_balance', who(t))])))
