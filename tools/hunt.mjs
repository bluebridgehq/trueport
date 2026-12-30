// Looks for trades where a Stellar pool and the Ethereum original it was rewritten from disagree. The trades are random:
// each token, the direction and the amount are picked without knowing about any mistake. Nothing is paid or saved.
//
//   npm run hunt                    Comet's code as it was in August 2026
//   npm run hunt fixed 200          200 trades on the version its authors fixed
//   npm run hunt guarded 40 7       the trades that seed 7 gives, on the one with the guard
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { attempt, difference, original, poolBooks, poolFee, poolTokens } from './opinion.mjs'
import { live } from './stellar.mjs'

const AT_ONCE = 6

/// The same seed always gives the same numbers, so anyone can look at the same trades.
function dice(seed) {
  let n = 0
  return () => createHash('sha256').update(`${seed} ${n++}`).digest().readUInt32BE() / 2 ** 32
}

/// A random trade. Amounts are spread evenly over sizes, from a speck to a third of the pool.
export function randomTrade(roll, tokens, held) {
  const pick = () => tokens[Math.floor(roll() * tokens.length)]
  const [sold, bought, exactOut] = [pick(), pick(), roll() < 0.5]
  const most = Number(held[exactOut ? bought : sold]) / 3
  return { sold, bought, exactOut, amount: BigInt(Math.floor(1000 * (most / 1000) ** roll())) }
}

/// Makes the trade on both and says how it went: `agree`, `differ`, `refused` by the pool, or `objected` by the guard.
export async function judge(pool, fee, trade) {
  const ours = await attempt(pool, trade)
  if (!ours.ok) return { trade, ours, went: ours.objected ? 'objected' : 'refused' }
  const there = await original(ours.before, fee, trade)
  const apart = there.ok && difference(ours, there, trade)
  return { trade, ours, there, apart, went: apart.same ? 'agree' : 'differ' }
}

/// The trades a seed gives on a pool, from one of them on.
export async function drawn(pool, seed, count, from = 0) {
  const [fee, tokens] = await Promise.all([poolFee(pool), poolTokens(pool)])
  const [held, roll] = [await poolBooks(pool, tokens), dice(seed)]
  return { fee, trades: Array.from({ length: from + count }, () => randomTrade(roll, tokens, held)).slice(from) }
}

export async function hunt(pool, { trades: count, seed, each = () => {} }) {
  const { fee, trades } = await drawn(pool, seed, count)
  const results = []
  for (let i = 0; i < trades.length; i += AT_ONCE) {
    const some = await Promise.all(trades.slice(i, i + AT_ONCE).map((t) => judge(pool, fee, t)))
    for (const r of some) each(r, results.push(r))
  }
  return results
}

const amount = (n) => (Number(n) / 1e7).toLocaleString('en', { maximumFractionDigits: 7 })
const NAMES = { [live.xlm]: 'XLM', [live.usdc?.stellar]: 'USDC' }
export const words = ({ sold, bought, exactOut, amount: n }) =>
  exactOut ? `buy ${amount(n)} ${NAMES[bought]} with ${NAMES[sold]}` : `sell ${amount(n)} ${NAMES[sold]} for ${NAMES[bought]}`

async function command([name = 'plain', trades = '40', seed = String(Date.now() % 100000)]) {
  const pool = live.guard[name]
  if (!pool || !(Number(trades) > 0)) return console.log('Use: npm run hunt [plain, fixed or guarded] [how many trades] [seed]')
  console.log(`${trades} random trades on ${pool}, seed ${seed}`)
  let first
  const each = (r, n) => {
    if (r.went !== 'differ' || first) return
    first = n
    console.log(`\nTrade ${n} differs: ${words(r.trade)}`)
    if (!r.there.ok) return console.log('  The original refuses it.')
    for (const t of new Set([r.trade.sold, r.trade.bought]))
      console.log(`  Books in ${NAMES[t]}: the pool says ${amount(r.ours.after[t].balance)}, the original says ${amount(r.there.after[t])}`)
  }
  const results = await hunt(pool, { trades: Number(trades), seed, each })
  const count = (went) => results.filter((r) => r.went === went).length
  console.log(
    `\nSame on both: ${count('agree')}. Different: ${count('differ')}. Refused by the pool: ${count('refused')}. Stopped by the guard: ${count('objected')}.`,
  )
  const most = results.filter((r) => r.went === 'agree').reduce((a, r) => (r.apart.most > a ? r.apart.most : a), 0n)
  console.log(`Where they agree, the biggest gap was ${most} of the last digit.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await command(process.argv.slice(2))
