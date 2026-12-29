// Runs the page: what the person does, what the contract answers, and what the building shows.
import { Building } from './building.mjs'
import { SAMPLES } from './samples.mjs'
import * as chain from './wallet.mjs'

const $ = (id) => document.getElementById(id)
const all = (q) => [...document.querySelectorAll(q)]
const write = (el, text) => el.textContent !== text && (el.textContent = text)
const press = (el, on) => el.setAttribute('aria-pressed', String(on))
const ON_STELLAR = 'https://stellar.expert/explorer/testnet/tx/'
const ON_ETHEREUM = 'https://etherscan.io/tx/'
const calm = matchMedia('(prefers-reduced-motion: reduce)')

const state = {
  flow: 0, // the swap on the tower: 0 waiting, 1 to 4 a floor, 5 done
  step: 0, // the floor being read
  altered: false,
  over: false, // the shop has crossed to Stellar
  xlm: 0,
  usdc: 0,
  back: false, // swapping USDC for XLM
  amount: 10, // what is being paid, in the coin it is paid in
  ready: false, // there is money on the table
  trade: null,
  replay: 'idle', // idle, running, answered or problem
  run: 0,
}
const rooms = Object.fromEntries(all('[data-room]').map((e) => [e.dataset.room, e]))
let building = null

function change(next) {
  Object.assign(state, next)
  building?.set(state)
}

// The 3D building. Without it the page still works, as text.
function build() {
  const tags = all('.tag').map((el) => {
    const { at, floor } = el.dataset
    return { el, room: el.parentNode.dataset.room, floor: Number(floor), at: at.includes(',') ? at.split(',').map(Number) : at }
  })
  try {
    building = new Building($('canvas'), rooms, tags, state)
    delete document.body.dataset.flat
  } catch (e) {
    console.warn(e)
    document.body.dataset.flat = 'yes'
  }
}
$('canvas').addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  building?.stop()
  building = null
  document.body.dataset.flat = 'yes'
})
$('canvas').addEventListener('webglcontextrestored', build)

for (const [name, room] of Object.entries(rooms)) {
  let drop
  room.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return
    const r = room.getBoundingClientRect()
    building?.hover(name, ((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1)
  })
  room.addEventListener('pointerleave', () => building?.hover('', 0, 0))
  room.addEventListener('pointerdown', (e) => {
    if (!building || e.target.closest('button')) return
    drop?.()
    const touch = e.pointerType === 'touch'
    let { clientX: x, clientY: y } = e
    const move = (n) => {
      building?.drag(n.clientX - x, touch ? 0 : n.clientY - y)
      ;({ clientX: x, clientY: y } = n)
    }
    if (touch) building.hover(name, 0, 0)
    building.held = true
    drop = () => {
      removeEventListener('pointermove', move)
      for (const end of ['pointerup', 'pointercancel']) removeEventListener(end, drop)
      drop = null
      if (!building) return
      building.held = false
      if (touch) building.hover('', 0, 0)
      building.wake()
    }
    addEventListener('pointermove', move)
    for (const end of ['pointerup', 'pointercancel']) addEventListener(end, drop)
  })
}

// A real swap, told again from the top of the tower.
const STORY = [
  "This is Stellar's test network, so none of it is real money.",
  "Checking it's really you.",
  'Opening the original Uniswap.',
  'Moving the money.',
  'Checking the answer.',
  'Done. 10 XLM went in, and 1.0412 USDC came out.',
]
function tell(flow) {
  change({ flow })
  write($('watch'), flow === 0 ? 'Watch a real swap' : flow === 5 ? 'Watch it again' : 'Swapping 10 XLM')
  write($('watch-says'), STORY[flow])
  $('watch-link').hidden = flow !== 5
  all('.tower .tag').forEach((tag, i) => (tag.dataset.hot = String(flow === i + 1)))
}
$('watch').onclick = () => {
  if (state.flow > 0 && state.flow < 5) return
  tell(1)
  const timer = setInterval(() => {
    tell(state.flow + 1)
    if (state.flow === 5) clearInterval(timer)
  }, 1250)
}

const MOVES = {
  usual:
    'Stellar works differently from Ethereum, so the app has to be written again. That means new code, new safety checks and a new wallet for the people who use it.',
  over: 'The app is copied across as it is. The same code runs, the same tools work, and people keep the wallet they have.',
}
let chosen = false
let crossing
function cross(over) {
  change({ over })
  press($('usual'), !over)
  press($('over'), over)
  write($('why-says'), over ? MOVES.over : MOVES.usual)
}
for (const id of ['usual', 'over'])
  $(id).onclick = () => {
    chosen = true
    clearTimeout(crossing)
    cross(id === 'over')
  }

// The four floors. They stay in place while the page scrolls past them, except on very short or very tall screens.
const steps = all('.step')
const pinned = () => rooms.build.offsetWidth > 0
function show(step) {
  change({ step })
  steps.forEach((el, i) => {
    el.dataset.on = String(i === step)
    el.dataset.past = String(i < step)
    el.querySelector('h3 button').setAttribute('aria-expanded', String(i === step || !pinned()))
  })
  alter(false)
}
function alter(altered) {
  change({ altered })
  press($('alter'), altered)
  write($('alter'), altered ? 'Put it back to 10' : 'Change 10 XLM to 99')
  write($('gate'), altered ? 'Refused. You only signed for 10 XLM.' : '')
  all('.letter').forEach((el) => write(el, altered ? '99 XLM, changed by someone' : '10 XLM, signed by you'))
}
$('alter').onclick = () => alter(!state.altered)
for (const button of all('[data-go]'))
  button.onclick = () => {
    const to = pinned() ? all('.stop')[button.dataset.go] : steps[button.dataset.go]
    to.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'start' })
  }

const FLOOR = 0.8 // how much of a screen each floor is read for, as in the stylesheet
function look() {
  $('bar').dataset.moved = scrollY > 8 ? 'yes' : 'no'
  if (pinned()) {
    const step = Math.max(0, Math.min(3, Math.round(-$('how').getBoundingClientRect().top / (innerHeight * FLOOR))))
    if (step !== state.step) show(step)
  }
  if (!chosen && !crossing && rooms.move.getBoundingClientRect().top < innerHeight * 0.45) crossing = setTimeout(() => cross(true), 1500)
  building?.wake()
}
addEventListener('scroll', look, { passive: true })
addEventListener('resize', look)

// The swap.
const money = (n, digits) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const FREE = 50
let pool = null
let busy = false
let topUp = true // false once the free money for this hour is gone

const xlm = (n) => `${money(n, n % 1 ? 2 : 0)} XLM`
const usdc = (n) => `${money(n, n ? 4 : 0)} USDC`
const slide = { there: 10, back: 100 } // XLM one way, and a share of the person's USDC the other way
const SLIDES = {
  there: { min: 1, max: 50, step: 1, says: 'How much XLM to swap' },
  back: { min: 10, max: 100, step: 10, says: 'How much of your USDC to swap' },
}
const way = () => (state.back ? 'back' : 'there')

/// Uniswap's own sum, so the answer follows the slider without asking each time.
function quote(amount) {
  const [a, b] = state.back ? [...pool].reverse() : pool
  const paid = amount * 997
  return Math.floor(((paid * b) / (a * 1000 + paid)) * 1e7) / 1e7
}
/// What the slider stands for. All of it means all of it, down to the last digit. Before they connect, 1 USDC is the example.
function amount() {
  if (!state.back) return slide.there
  const held = chain.me ? state.usdc : 1
  return slide.back === 100 ? held : Math.floor(held * slide.back * 100) / 1e4
}
const short = () => (state.back ? !state.amount : state.amount > state.xlm)
function priced() {
  const [gives, gets] = state.back ? [usdc, xlm] : [xlm, usdc]
  if (state.amount !== amount()) change({ amount: amount() })
  write($('pay'), gives(state.amount))
  write($('get'), pool ? gets(quote(state.amount)) : state.back ? 'XLM' : 'USDC')
}
function turnRound(back) {
  change({ back, trade: null })
  press($('there'), !back)
  press($('back'), back)
  const { says, ...limits } = SLIDES[way()]
  Object.assign($('amount'), limits)
  $('amount').value = slide[way()]
  write($('slide-says'), says)
}
function shop() {
  priced()
  const { me, temporary } = chain
  const wanting = state.back ? 'Swap some XLM first' : topUp ? `Get ${FREE} free test XLM` : `Swap ${xlm(state.amount)}`
  if (!busy) write($('next'), !me ? 'Connect MetaMask' : short() ? wanting : `Swap ${$('pay').textContent}`)
  $('next').disabled = busy || !!(me && short() && !state.back && !topUp)
  for (const id of ['other', 'there', 'back', 'amount']) $(id).disabled = busy
  write($('other'), !me ? 'No MetaMask? Use a temporary wallet' : temporary ? 'Use MetaMask instead' : 'Use another account')
  write($('holds'), state.ready ? `You: ${xlm(state.xlm)} and ${money(state.usdc, state.usdc ? 2 : 0)} USDC` : 'You')
}
function say(text, stellar) {
  write($('swap-says'), text)
  $('swap-link').hidden = !stellar
  if (stellar) $('swap-link').href = ON_STELLAR + stellar
}
async function count() {
  const [holds, reserves] = await Promise.all([chain.me ? chain.balances() : { xlm: 0, usdc: 0 }, chain.pool()])
  pool = reserves
  change({ ...holds, ready: holds.xlm > 0 || holds.usdc > 0 })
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
}
async function arrive() {
  topUp = true
  change({ trade: null })
  await count()
  if (!chain.me) return say('MetaMask is no longer connected to this page.')
  say(state.xlm >= 1 ? "You're connected. Pick an amount and swap." : "You're connected. Get some test XLM to begin.")
}
const connect = () =>
  during('Connecting', async () => {
    say('Waiting for you in MetaMask.')
    await chain.connect(() => arrive().then(shop, () => {}))
    await arrive()
  })
const getMoney = () =>
  during('Sending your test XLM', async () => {
    say('Stellar is sending it, which takes about 10 seconds.')
    change({ trade: null })
    try {
      await chain.getTestMoney()
    } catch (e) {
      if (/last hour/.test(e.message)) topUp = false
      throw e
    }
    await count()
    say(chain.temporary ? 'It arrived. Pick an amount and swap.' : 'It arrived. MetaMask will ask you to approve the swap.')
  })
const swap = () => {
  const { amount, back, ...before } = state
  const [paid, got] = back ? ['usdc', 'xlm'] : ['xlm', 'usdc']
  return during(`Swapping ${$('pay').textContent}`, async () => {
    const stellar = await chain.swap(amount, back, say)
    await count()
    const trade = { back, [paid]: amount, [got]: state[got] - before[got] }
    building?.begin('swapped')
    change({ trade })
    say(`Done. You got ${back ? xlm(trade.xlm) : usdc(trade.usdc)}, on Stellar.`, stellar)
  })
}
$('next').onclick = () => (!chain.me ? connect() : !short() ? swap() : state.back ? $('there').click() : getMoney())
$('other').onclick = () => {
  if (chain.me) return connect()
  return during('Making a wallet', async () => {
    say('Making a wallet in this page.')
    await chain.useTemporary()
    await arrive()
    if (!state.xlm) say("It's ready, and it's gone when you close this tab. Get some test XLM to begin.")
  })
}
$('amount').oninput = (e) => {
  slide[way()] = Number(e.target.value)
  shop()
}
for (const id of ['there', 'back'])
  $(id).onclick = () => {
    if (id === way()) return
    turnRound(id === 'back')
    shop()
    if (!chain.me) say('MetaMask will ask to connect, and to add the network.')
    else say(state.back && short() ? "You don't have any USDC yet." : 'Pick an amount and swap.')
  }

// Replays.
const NUMBERS = 'no one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
  ' ',
)
const some = (n, thing) => `${NUMBERS[n] ?? n} ${thing}${n === 1 ? '' : 's'}`
const capital = (s) => s[0].toUpperCase() + s.slice(1)
const PROBLEMS = {
  wrong: ["That isn't a transaction.", 'It should start with 0x and be 66 characters long. You can copy one from any page on Etherscan.'],
  unknown: ["Ethereum doesn't know that one.", "Check that you copied all of it, and that it's from Ethereum's main network."],
  waiting: ['Ethereum is still working on that one.', 'Try again in about a minute.'],
  old: ['That one is too old.', 'We can only look back about 15 minutes. Paste a newer one, or pick one above.'],
  kind: ["We can't run that kind yet.", "It carries blobs or a temporary smart account, which are Ethereum's two newest kinds. Try another."],
  big: ['That one is too big.', 'It needs more than a single Stellar transaction is allowed to use. Try another.'],
  busy: ['A lot of people are comparing.', 'Please try again in a minute.'],
  node: ["The free Ethereum service isn't answering.", 'We read recent transactions from it. The first three above are saved here, so they still work.'],
  depends: ["This one can't run alone.", "It needs an earlier transaction first. Ethereum's own software can't run it alone either, so try another."],
  different: ['The answers are different.', "That shouldn't happen, and we'd like to know about it. Both answers are below."],
}
const working = ({ step, place, contracts }) =>
  ({
    waiting: place > 1 ? `${capital(some(place - 1, 'comparison'))} before yours.` : 'Yours is next.',
    reading: 'Reading what it started from on Ethereum.',
    copying: `Copying the code of ${some(contracts, 'contract')} to Stellar.`,
    running: 'This usually takes about 10 seconds.',
  })[step]

function summary({ swaps, payments, contracts, ethereum }) {
  const kinds = [swaps && some(swaps, 'swap'), payments && some(payments, 'payment')].filter(Boolean)
  const what = kinds.join(' and ') || (contracts ? `a call through ${some(contracts, 'contract')}` : 'a plain ETH payment')
  if (!ethereum.ok) return 'It failed on Ethereum, and it failed in the same way on Stellar.'
  return `${capital(what)}, and every result matches to the last digit.`
}
function lines({ ethereum, stellar, fee, share }) {
  const row = (name, show) => {
    const tr = document.createElement('tr')
    const th = Object.assign(document.createElement('th'), { scope: 'row', textContent: name })
    tr.append(th, ...[ethereum, stellar].map((x) => Object.assign(document.createElement('td'), { textContent: show(x) })))
    return tr
  }
  $('answers').replaceChildren(
    row('Result', (x) => (x.ok ? 'Went through' : 'Failed')),
    row('Gas used', (x) => money(x.gas, 0)),
    row('Events', (x) => String(x.events)),
    row('Fingerprint', (x) => x.eventsHash),
  )
  write($('cost'), `It cost ${fee.toFixed(4)} XLM in Stellar fees, and used ${(share * 100).toFixed(1)}% of what one Stellar transaction may use.`)
}
function verdict(title, more, result) {
  write($('end'), title)
  write($('end-more'), more)
  $('links').hidden = !result?.transaction
  $('lines').hidden = !result?.stellar
  if (!result?.stellar) return
  $('on-ethereum').href = ON_ETHEREUM + result.hash
  $('on-stellar').href = ON_STELLAR + result.transaction
  lines(result)
}
function fail(why) {
  change({ replay: 'problem' })
  verdict(...(PROBLEMS[why] ?? ['Something went wrong.', "It wasn't you. Please try again, or pick another."]))
}

/// Runs one transaction on Stellar and gives back what happened, or nothing once the person has asked for something else.
let turn = 0
async function run(hash, mine) {
  let job = await chain.rpc('verbatim_replay', [hash])
  while (mine === turn && job && job.step !== 'done') {
    write($('end-more'), working(job))
    await chain.sleep(900)
    job = await chain.rpc('verbatim_replayState', [hash])
  }
  if (mine !== turn) return null
  if (!job?.result) return { why: job?.problem.why }
  return job.result.verdict === 'depends' ? { why: 'depends' } : { result: job.result }
}
// When we choose the transaction, one that can't run here only means choosing again. A different answer is never skipped.
const SKIPPED = {
  depends: 'The one we found needs an earlier transaction first. Trying another.',
  kind: "The one we found is a kind we can't run yet. Trying another.",
  big: 'The one we found is too big for one Stellar transaction. Trying another.',
}
async function compare(wanted, button) {
  const mine = ++turn
  all('.picks button').forEach((b) => press(b, b === button))
  if (wanted && !/^0x[0-9a-f]{64}$/i.test(wanted)) return fail('wrong')
  change({ replay: 'running' })
  verdict('Running it on Stellar.', wanted ? 'Getting ready.' : 'Finding one on Ethereum.')
  try {
    let done
    for (let tries = 0; tries < 4; tries++) {
      done = await run(wanted || (await chain.rpc('verbatim_recentTransaction')), mine)
      if (!done) return
      if (wanted || !SKIPPED[done.why]) break
      write($('end-more'), SKIPPED[done.why])
      await chain.sleep(2200)
      if (mine !== turn) return
    }
    const { why, result } = done
    if (!result) return fail(why)
    if (result.verdict === 'different') {
      change({ replay: 'problem' })
      return verdict(...PROBLEMS.different, result)
    }
    change({ replay: 'answered', run: parseInt(result.hash.slice(2, 6), 16) % 97 })
    building?.begin('compared')
    write($('end-more'), 'Comparing the two answers line by line.')
    if (building && !calm.matches) await chain.sleep(1900)
    if (mine === turn) verdict('Exactly the same.', summary(result), result)
  } catch (e) {
    console.warn(e)
    if (mine === turn) fail()
  }
}
for (const button of all('.picks button')) button.onclick = () => compare(button.dataset.hash, button)
$('ask').onsubmit = (e) => {
  e.preventDefault()
  // a whole Etherscan link works too
  const typed = $('hash').value.trim()
  compare(typed.match(/0x[0-9a-f]{64}\b/i)?.[0] ?? (typed || 'nothing'))
}

// The developer part.
function sample(name) {
  all('[data-tool]').forEach((b) => press(b, b.dataset.tool === name))
  const { code, says } = SAMPLES[name]
  write($('sample'), code.replaceAll('{address}', chain.RPC))
  write($('sample-says'), says)
}
for (const button of all('[data-tool]')) button.onclick = () => sample(button.dataset.tool)
all('.address').forEach((el) => write(el, location.origin))

build()
show(0)
sample('MetaMask')
shop()
look()
count().then(shop, (e) => console.warn(e))
