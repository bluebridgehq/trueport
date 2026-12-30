// Lets the page try a trade on the pool with the guard and on the one without it. All of it is a trial, so nothing moves.
import { attempt, difference, original, poolBooks, poolFee } from '../tools/opinion.mjs'
import { drawn, judge, words } from '../tools/hunt.mjs'
import { live } from '../tools/stellar.mjs'

const TOKENS = { XLM: live.xlm, USDC: live.usdc.stellar }
const POOLS = ['plain', 'fixed', 'guarded']
const AT_ONCE = 6
const MOST_TRADES = 240
const whole = (n) => Number(n) / 1e7
const named = (amounts) => Object.fromEntries(Object.entries(TOKENS).map(([name, t]) => [name, whole(amounts[t])]))

/// How a trade went on one pool: what it paid out, what it really holds afterwards, and what its books say.
async function tried(pool, trade) {
  const [r, had] = await Promise.all([attempt(pool, trade), poolBooks(pool, Object.values(TOKENS))])
  if (!r.ok) return { raw: r, ok: false, stopped: r.objected, why: r.why, holds: named(had), books: named(had) }
  const holds = Object.fromEntries(Object.entries(r.before).map(([t, { balance }]) => [t, balance]))
  holds[trade.sold] += r.paid
  holds[trade.bought] -= r.got
  const books = Object.fromEntries(Object.entries(r.after).map(([t, { balance }]) => [t, balance]))
  return { raw: r, ok: true, got: whole(r.got), holds: named(holds), books: named(books), before: named(had) }
}

export async function secondOpinion([{ sell, get, amount } = {}]) {
  const [sold, bought, n] = [TOKENS[sell], TOKENS[get], Number(amount)]
  if (!sold || !bought || !(n >= 1e-7 && n <= 1e6)) throw new Error('a trade needs two tokens, XLM or USDC, and an amount')
  const trade = { sold, bought, amount: BigInt(Math.round(n * 1e7)) }
  const [{ raw, ...plain }, { raw: _, ...guarded }, fee] = await Promise.all([
    tried(live.guard.plain, trade),
    tried(live.guard.guarded, trade),
    poolFee(live.guard.plain),
  ])
  if (!raw.ok) return { plain, guarded }
  const there = await original(raw.before, fee, trade)
  if (!there.ok) return { plain, guarded, original: { ok: false } }
  const after = { ...Object.fromEntries(Object.entries(raw.before).map(([t, r]) => [t, r.balance])), ...there.after }
  return { plain, guarded, original: { ok: true, got: whole(there.got), books: named(after), same: difference(raw, there, trade).same } }
}

/// A few of the random trades that a seed gives. The command line gives the same ones for the same seed.
export async function huntSome([name, seed, from = 0]) {
  if (!POOLS.includes(name) || !/^\d{1,9}$/.test(seed) || !(from >= 0 && from < MOST_TRADES && from % 1 === 0))
    throw new Error('that is not a pool we can look at')
  const pool = live.guard[name]
  const { fee, trades } = await drawn(pool, String(seed), AT_ONCE, from)
  const results = await Promise.all(trades.map((t) => judge(pool, fee, t)))
  return results.map(({ trade, went, ours, there }) => {
    const said = { went, words: words(trade), size: Number(trade.amount) }
    if (went !== 'differ' || !there.ok) return said
    const wrong = Object.entries(TOKENS).filter(([, t]) => t in there.after && ours.after[t].balance !== there.after[t])
    return { ...said, books: wrong.map(([token, t]) => ({ token, pool: whole(ours.after[t].balance), original: whole(there.after[t]) })) }
  })
}
