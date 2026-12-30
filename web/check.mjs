// The page where the same trade is tried on two pools: one that asks Balancer's original first, and one that doesn't.
import { $, all, openRooms, press, write } from './common.mjs'
import { RESULTS } from './building.mjs'
import { COINS, WAITING, amount, lost, openPools, start } from './pools.mjs'
import * as chain from './wallet.mjs'

const TRADES = 36
const AT_ONCE = 6
/// A number with as many digits as it takes to see how it differs from another one.
const apart = (n, other) => [2, 4, 7].map((d) => n.toFixed(d)).find((text, i) => text !== other.toFixed([2, 4, 7][i])) ?? String(n)
const change = openRooms({ asked: WAITING, tries: Array(TRADES).fill(null) })

const el = (tag, props, ...inside) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...inside)
  return e
}
/// Lays the two pools side by side. What a pool's books get wrong is marked.
function lay(coin, got, pools) {
  const rows = [
    ['You get', ...pools.map((p) => (!p ? 'Nothing yet' : p.ok ? `${amount(p.got)} ${got}` : p.stopped ? 'Cancelled' : 'Refused'))],
    [`${coin} in the pool`, ...pools.map((p) => amount(p?.holds[coin] ?? start.holds[COINS.indexOf(coin)]))],
    [`${coin} in its books`, ...pools.map((p) => amount(p?.books[coin] ?? start.books[COINS.indexOf(coin)]))],
  ]
  $('slip').replaceChildren(
    ...rows.map(([name, ...cells], r) =>
      el(
        'tr',
        {},
        el('th', { scope: 'row', textContent: name }),
        ...cells.map((text, i) => el('td', { textContent: text, className: r === 2 && lost(pools[i], coin) ? 'off' : '' })),
      ),
    ),
  )
}
const trade = openPools(change, lay)

$('mine').onsubmit = (e) => {
  e.preventDefault()
  const n = Number($('amount').value.replaceAll(',', ''))
  if (n > 0) return trade({ sell: $('sell').value, get: $('get').value, amount: n })
  $('amount').focus()
}
lay('XLM', 'USDC', [null, null])

// The second half: random trades, a few at a time.
const WENT = {
  agree: ['same', 'Same as the original'],
  differ: ['different', 'Different'],
  objected: ['depends', 'Stopped by the guard'],
  refused: ['none', 'Refused by the pool itself'],
}
const tall = (size) => Math.max(0, Math.log10(size) - 3) / 7
function count(results) {
  $('keys').replaceChildren(
    ...Object.entries(WENT)
      .map(([went, [colour, name]]) => [name, colour, results.filter((r) => r.went === went).length])
      .filter(([, , n]) => n)
      .map(([name, colour, n]) => {
        const li = el('li', { textContent: `${name}: ${n}` })
        li.style.setProperty('--dot', RESULTS[colour])
        return li
      }),
  )
}
let round = 0
async function hunt(button) {
  const mine = ++round
  const pool = button.dataset.pool
  const seed = String(Math.floor(Math.random() * 1e6))
  all('[data-pool]').forEach((b) => press(b, b === button))
  const results = []
  change({ tries: Array(TRADES).fill(null) })
  count(results)
  write($('found'), 'Trying random trades.')
  write($('found-more'), 'Each one goes to the pool and to the original.')
  try {
    for (let from = 0; from < TRADES; from += AT_ONCE) {
      const some = await chain.rpc('verbatim_hunt', [pool, seed, from])
      if (mine !== round) return
      results.push(...some)
      change({ tries: Array.from({ length: TRADES }, (_, i) => results[i] && { result: WENT[results[i].went][0], tall: tall(results[i].size) }) })
      count(results)
    }
    const how = (went) => results.filter((r) => r.went === went).length
    const first = results.findIndex((r) => r.went === 'differ')
    const again = `To see these same trades again, run npm run hunt ${pool} ${TRADES} ${seed}.`
    if (first >= 0) {
      const { words, books } = results[first]
      const [b] = books ?? []
      write($('found'), `Trade ${first + 1} gave it away.`)
      const said = b ? `the pool's books say ${apart(b.pool, b.original)} and the original's say ${apart(b.original, b.pool)}.` : 'the original refuses it.'
      write($('found-more'), `${words[0].toUpperCase()}${words.slice(1)}, and ${said} ${again}`)
    } else if (how('objected')) {
      write($('found'), `Stopped ${how('objected')} bad trades.`)
      write($('found-more'), `None got through, and all ${how('agree')} good ones did. ${again}`)
    } else {
      write($('found'), 'Nothing to find.')
      write($('found-more'), `The mistake is gone, and the ${how('agree')} trades the pool accepted match the original. ${again}`)
    }
  } catch (e) {
    console.warn(e)
    if (mine !== round) return
    write($('found'), "We couldn't ask.")
    write($('found-more'), chain.explain(e))
  }
}
for (const button of all('[data-pool]')) button.onclick = () => hunt(button)
