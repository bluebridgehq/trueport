// Trade check: the same trade on two pools, one that asks Balancer's original first and one that doesn't. The home page and
// the Trade check page both have them.
import { $, ON_STELLAR, all, building, calm, press, write } from './common.mjs'
import * as chain from './wallet.mjs'

const { made } = chain.live.guard
export const COINS = ['XLM', 'USDC']
const pair = (o) => COINS.map((c) => o[c])
export const amount = (n, digits = 2) => n.toLocaleString('en-US', { maximumFractionDigits: n && n < 0.01 ? 7 : digits })
export const start = { holds: [820, 36.248634], books: [820, 36.248634], before: [820, 36.248634] }
export const WAITING = { step: 'idle', pools: [start, start], trade: null }
export const lost = (p, coin) => (p?.ok && Math.abs(p.holds[coin] - p.books[coin]) > 1e-5 ? p.holds[coin] - p.books[coin] : 0)

function tell({ sell, get }, { plain, guarded, original }) {
  const gone = lost(plain, sell)
  if (guarded.stopped && gone)
    return [
      'The guard cancelled it.',
      `Without the guard, the pool loses track of ${amount(gone)} ${sell}: it holds them, but its books don't say so. With the guard, the pool asked Balancer's original, heard a different number, and undid the trade.`,
    ]
  if (guarded.stopped) return ['The guard cancelled it.', `It asked Balancer's original, and ${guarded.why}.`]
  if (!plain.ok)
    return [
      'Both pools refused it.',
      plain.why === 'the pool refused it' ? 'The pool has its own limits, and this is outside them.' : `The pool has its own limits: ${plain.why}.`,
    ]
  return [
    'Both went through.',
    `The original agrees on everything: you get ${amount(plain.got)} ${get}, and the books are right. The guard only steps in when something is wrong.`,
  ]
}

/// Makes the buttons on the page try their trade on both pools. `lay` is told what each pool did.
export function openPools(change, lay = () => {}) {
  let turn = 0
  async function trade({ sell, get, amount: n }, button) {
    const mine = ++turn
    all('[data-trade]').forEach((b) => press(b, b === button))
    $('real').hidden = $('lost').hidden = $('no').hidden = true
    change({ asked: { ...WAITING, step: 'asking' } })
    lay(sell, get, [null, null])
    write($('asked'), 'Asking both pools.')
    write($('asked-more'), `Sell ${amount(n)} ${sell} for ${get}.`)
    try {
      const [r] = await Promise.all([chain.rpc('verbatim_tradeCheck', [{ sell, get, amount: n }]), calm.matches ? null : chain.sleep(700)])
      if (mine !== turn) return
      building?.begin('told')
      const seen = (p) => ({ holds: pair(p.holds), books: pair(p.books), before: pair(p.before ?? p.holds), back: !p.ok, stopped: p.stopped })
      change({ asked: { step: 'told', pools: [seen(r.plain), seen(r.guarded)], trade: { sold: COINS.indexOf(sell), bought: COINS.indexOf(get) } } })
      lay(sell, get, [r.plain, r.guarded])
      const [head, more] = tell({ sell, get }, r)
      write($('asked'), head)
      write($('asked-more'), more)
      const gone = lost(r.plain, sell)
      $('real').hidden = !(r.guarded.stopped && gone)
      if (!building || !calm.matches) await chain.sleep(1000)
      if (mine !== turn) return
      write($('lost-says'), `${amount(gone, 1)} ${sell} not in the books`)
      $('lost').hidden = !gone
      $('no').hidden = !r.guarded.stopped
      change({})
    } catch (e) {
      console.warn(e)
      if (mine !== turn) return
      change({ asked: WAITING })
      write($('asked'), "We couldn't ask.")
      write($('asked-more'), chain.explain(e))
    }
  }
  $('landed').href = ON_STELLAR + made['attack without the guard']
  $('stopped').href = ON_STELLAR + made['attack stopped']
  for (const button of all('[data-trade]'))
    button.onclick = () => {
      const [sell, get, n] = button.dataset.trade.split(',')
      trade({ sell, get, amount: Number(n) }, button)
    }
  return trade
}
