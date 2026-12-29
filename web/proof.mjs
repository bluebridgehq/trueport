// The page with every transaction we replayed, one block for each.
import { RESULTS } from './building.mjs'
import { $, ON_ETHEREUM, ON_STELLAR, building, openRooms, press, rooms, short, write } from './common.mjs'

const count = (n) => n.toLocaleString('en-US')
const KINDS = {
  same: ['The same', 'Stellar did exactly what Ethereum did: the same result, the same gas and the same events, to the last digit.'],
  depends: ['Can\u2019t run alone', "These need an earlier transaction from the same block to go first. Ethereum's own software can't run them alone either."],
  different: [
    'Different',
    "Stellar gave another answer than Ethereum. The contract in this one asks for the hash of an earlier block. Stellar doesn't show those to contracts, so it got a zero and stopped.",
  ],
  none: ['Not run', 'These are a kind we can\u2019t run yet, too big for one Stellar transaction, or could not be read from Ethereum in time.'],
}
const WAS = { payment: 'A plain ETH payment', call: 'A contract call', creation: 'A new contract' }
const SAID = {
  same: 'The same on Stellar',
  depends: 'Can\u2019t run alone',
  different: 'Different on Stellar',
  kind: 'A kind we can\u2019t run yet',
  big: 'Too big for one Stellar transaction',
  'not run': 'Ethereum\u2019s node did not answer in time',
}

const [head, ...rows] = (await fetch('replays.csv').then((r) => r.text())).trim().split('\n')
const names = head.split(',')
const all = rows.map((row) => {
  const r = Object.fromEntries(row.split(',').map((v, i) => [names[i], v]))
  return { ...r, said: r.result, result: KINDS[r.result] ? r.result : 'none', gas: Number(r.gas) }
})
// Gas runs from thousands to millions, so each step up in height is a doubling.
const [least, most] = [21_000, Math.max(...all.map((r) => r.gas))]
for (const r of all) r.tall = r.gas > least ? Math.log(r.gas / least) / Math.log(most / least) : 0
all.sort((a, b) => b.gas - a.gas)

const state = { replays: all, only: '', picked: -1 }
const change = openRooms(state)
const room = rooms.field
const what = (r) => `${WAS[r.action]}${r.events > 0 ? ` with ${r.events} event${r.events === '1' ? '' : 's'}` : ''}`
const link = (href, textContent) => Object.assign(document.createElement('a'), { href, textContent, target: '_blank', rel: 'noopener' })

let kept = -1
function point(i) {
  if (i === state.picked) return
  change({ picked: i })
  $('flag').hidden = i < 0
  if (i >= 0) write($('flag-says'), `${what(all[i])}. ${SAID[all[i].said]}`)
}
function keep(i) {
  kept = i
  point(i)
  if (i < 0) return write($('picked'), 'Point at a block to see what it was. Press it to keep it here.')
  const r = all[i]
  const more = r.gas ? `, ${count(r.gas)} gas` : ''
  const cost = r.share ? ` It used ${(r.share * 100).toFixed(1)}% of what one Stellar transaction may use.` : ''
  $('picked').replaceChildren(`${what(r)}${more}. ${SAID[r.said]}.${cost} `, link(`${ON_ETHEREUM}tx/${r.ethereum}`, 'See it on Ethereum'))
  if (r.stellar) $('picked').append(' ', link(ON_STELLAR + r.stellar, 'See it on Stellar'))
}
room.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' || !building || building.held) return
  const i = building.under(e.clientX, e.clientY)
  point(i < 0 ? kept : i)
})
room.addEventListener('pointerleave', () => point(kept))
room.addEventListener('click', (e) => building && keep(building.under(e.clientX, e.clientY)))

function only(kind) {
  change({ only: kind })
  for (const b of $('kinds').children) press(b, b.dataset.kind === kind)
  write($('kind-says'), kind ? KINDS[kind][1] : summary)
  list()
}
const how = (kind) => all.filter((r) => r.result === kind).length
const summary =
  `${count(how('same'))} came out exactly the same as on Ethereum. ` +
  `${count(how('depends'))} can\u2019t run alone, on Stellar or anywhere else. ` +
  `${how('different') ? count(how('different')) : 'None'} came out different.`
write($('how-many'), count(all.length))
$('kinds').append(
  ...[['', 'All of them', all.length], ...Object.entries(KINDS).map(([kind, [name]]) => [kind, name, how(kind)])].map(([kind, name, n]) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `${name}, ${count(n)}` })
    b.dataset.kind = kind
    if (kind) b.style.setProperty('--dot', RESULTS[kind])
    b.onclick = () => only(kind)
    return b
  }),
)

/// The same results as a table, for reading and for people who can't use the blocks.
function list() {
  if (!$('list').open) return
  const cell = (tag, ...inside) => {
    const c = document.createElement(tag)
    c.append(...inside)
    return c
  }
  $('rows').replaceChildren(
    ...all
      .filter((r) => !state.only || r.result === state.only)
      .map((r) => {
        const first = cell('th', link(`${ON_ETHEREUM}tx/${r.ethereum}`, short(r.ethereum)))
        first.scope = 'row'
        const last = r.stellar ? link(ON_STELLAR + r.stellar, short(r.stellar)) : ''
        return cell('tr', first, cell('td', what(r)), cell('td', r.gas ? count(r.gas) : ''), cell('td', SAID[r.said]), cell('td', last))
      }),
  )
}
$('list').ontoggle = list
only('')
