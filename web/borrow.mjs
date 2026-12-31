// The page where people borrow from the original Liquity.
import { $, ON_STELLAR, building, openRooms, short, write } from './common.mjs'
import * as chain from './wallet.mjs'
import * as liquity from './loans.mjs'

const { BORROW, FEE, KEPT, LEAST, MOST } = liquity
const OWED = BORROW + FEE + KEPT
const change = openRooms({ loan: { cover: 1.6, open: false } })
const whole = (n) => Math.round(n).toLocaleString('en-US')
const percent = (n) => `${Math.round(n * 100)}%`
const cents = (n) => `$${n.toFixed(4)}`
const el = (tag, props, ...inside) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...inside)
  return e
}

let price = 0
let loans = []
let more = 0 // open loans that are not in the list
let mine = null // the person's own loan
let held = 0 // XLM they have
let busy = false
const least = () => Math.ceil((OWED * 1.2) / price / 500) * 500
const most = () => Math.min(MOST, Math.floor((OWED * 2.4) / price / 500) * 500)

const now = () => (mine ? mine : { xlm: Number($('amount').value), debt: OWED })
function draw() {
  const { xlm, debt } = now()
  const then = (price * Number($('fall').value)) / 100
  const cover = (xlm * then) / debt
  const failing = cover < LEAST
  const line = (debt * LEAST) / xlm
  change({ loan: { cover, open: !!mine } })
  write($('tag-locked'), `${mine ? 'Your' : 'This'} XLM: $${whole(xlm * then)}`)
  write($('tag-line'), `Stay above $${whole(debt * LEAST)}`)
  write($('tag-debt'), `Your loan: $${whole(debt)}`)
  const fallen = Math.round(100 - Number($('fall').value))
  const at = fallen ? `At ${cents(then)}, ${Math.abs(fallen)}% ${fallen > 0 ? 'lower' : 'higher'}` : `Today, at ${cents(then)}`
  write(
    $('fall-says'),
    failing
      ? `${at}, anyone may close this loan. You'd keep the ${whole(debt - FEE - KEPT)} dollars and lose the XLM.`
      : `${at}, your XLM covers ${percent(cover)} of the loan. It's safe until XLM drops to ${cents(line)}, when the coins sink to the ring.`,
  )
}

function shop() {
  const { xlm, debt } = now()
  write($('lock-says'), mine ? 'You locked' : 'You lock')
  write($('lock'), `${whole(xlm)} XLM`)
  write($('owe-says'), mine ? 'You owe' : 'You get')
  write($('owe'), `${whole(mine ? debt - KEPT : BORROW)} dollars`)
  $('slide').hidden = !!mine
  write($('safe'), mine ? 'Pay it back any time to unlock your XLM.' : `The XLM is worth ${percent((xlm * price) / debt)} of the loan. Lock more to be safer.`)
  const poor = held < xlm
  if (!busy) write($('next'), !chain.me ? 'Connect MetaMask' : mine ? 'Pay it back' : poor ? 'Get free test XLM' : `Borrow ${whole(BORROW)} dollars`)
  for (const id of ['next', 'other', 'amount']) $(id).disabled = busy
  write($('other'), !chain.me ? 'No MetaMask? Use a temporary wallet' : chain.temporary ? 'Use MetaMask instead' : 'Use another account')
  draw()
}

function list() {
  $('loans-more').hidden = !more
  write($('loans-more'), `And ${more} more that are safer than these.`)
  const at = (cover) => Math.min(1, Math.max(0, (cover - 1) / 2))
  $('loans').replaceChildren(
    ...loans.map((l) => {
      const cover = (l.xlm * price) / l.debt
      const dot = el('i', { title: percent(cover) })
      dot.dataset.went = cover < LEAST ? 'different' : 'same'
      dot.style.setProperty('--at', at(cover))
      const name = chain.me && l.owner.toLowerCase() === chain.me.toLowerCase() ? 'Yours' : l.ours ? 'Trueport\u2019s own' : short(l.owner)
      const close = el('button', { type: 'button', className: 'plain', textContent: 'Close it', disabled: busy })
      close.onclick = () => closeRisky(l)
      return el(
        'li',
        {},
        el('div', {}, el('b', { textContent: name }), el('small', { textContent: `${whole(l.xlm)} XLM for ${whole(l.debt)} dollars` })),
        el('div', { className: 'lane' }, dot),
        cover < LEAST ? close : el('span', { textContent: `Covered ${percent(cover)}` }),
      )
    }),
  )
}

function say(text, stellar) {
  write($('says'), text)
  $('says-link').hidden = !stellar
  if (stellar) $('says-link').href = ON_STELLAR + stellar
}
async function look() {
  const seen = await liquity.look(chain.me)
  ;({ price, loans, more, mine, held } = seen)
  const slider = $('amount')
  if (!slider.max || slider.max === '100') Object.assign(slider, { min: least(), max: most(), value: Math.round((OWED * 1.65) / price / 500) * 500 })
}
async function during(label, work) {
  busy = true
  write($('next'), label)
  shop()
  try {
    await work()
  } catch (e) {
    console.warn(e)
    say(chain.explain(e))
  }
  busy = false
  shop()
  list()
}
async function arrive() {
  await look()
  if (!chain.me) return say('MetaMask is no longer connected to this page.')
  say(mine ? 'Welcome back. Your loan is still open.' : held ? "You're connected. Pick how much to lock." : "You're connected. Get some test XLM to begin.")
}
const connect = () =>
  during('Connecting', async () => {
    say('Waiting for you in MetaMask.')
    await chain.connect(() => arrive().then(shop, () => {}))
    await arrive()
  })
const getMoney = () =>
  during('Sending your test XLM', async () => {
    say('Stellar is sending it, which takes about 15 seconds.')
    await liquity.getMoney()
    await look()
    say(`It arrived. You have ${whole(held)} XLM.`)
  })
const borrow = () =>
  during('Borrowing', async () => {
    const stellar = await liquity.borrow(Number($('amount').value), say)
    await look()
    building?.begin('opened')
    say(`Done. You have ${whole(BORROW)} dollars, and your XLM is locked.`, stellar)
  })
const payBack = () =>
  during('Paying it back', async () => {
    const { xlm } = mine
    const stellar = await liquity.payBack(say)
    await look()
    say(`Done. The loan is gone, and your ${whole(xlm)} XLM is back.`, stellar)
  })
const closeRisky = (loan) =>
  during('Closing a loan', async () => {
    if (!chain.me) throw new Error('Connect a wallet first, so Liquity knows who to pay.')
    const stellar = await liquity.close(loan.owner, say)
    await look()
    say('Done. You closed it, and Liquity paid you for that.', stellar)
  })
$('next').onclick = () => (!chain.me ? connect() : mine ? payBack() : held < Number($('amount').value) ? getMoney() : borrow())
$('other').onclick = () => {
  if (chain.me) return connect()
  return during('Making a wallet', async () => {
    say('Making a wallet in this page.')
    await chain.useTemporary()
    await arrive()
    if (!held) say("It's ready, and it's gone when you close this tab. Get some test XLM to begin.")
  })
}
$('amount').oninput = shop
$('fall').oninput = draw

const { failed } = liquity
if (failed) {
  write($('story'), failed.story[0])
  write($('story-more'), failed.story[1])
  $('opened').href = ON_STELLAR + failed.opened
  $('closed').hidden = !failed.closed
  if (failed.closed) $('closed').href = ON_STELLAR + failed.closed
  $('slip').replaceChildren(...failed.rows.map(([name, text]) => el('tr', {}, el('th', { scope: 'row', textContent: name }), el('td', { textContent: text }))))
}
await look()
shop()
list()
