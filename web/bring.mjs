// The page where someone brings a contract from Ethereum to Stellar.
import { $, ON_ETHEREUM, ON_STELLAR, all, building, openRooms, press, write } from './common.mjs'
import * as chain from './wallet.mjs'

const state = { step: 'idle', code: null } // idle, finding, found, creating, created or problem
const change = openRooms(state)
const count = (n) => n.toLocaleString('en-US')
let contract = null // the one on Ethereum
let copy = null // its address on Stellar
let turn = 0

function tell(title, more, careful = '') {
  write($('end'), title)
  write($('end-more'), more)
  write($('careful'), careful)
  $('careful').hidden = !careful
}
function buttons() {
  $('ready').hidden = !['found', 'creating'].includes(state.step)
  $('create').disabled = state.step === 'creating'
  write($('create'), state.step === 'creating' ? 'Creating it' : 'Create it on Stellar')
  $('wallet').hidden = state.step === 'creating' || (!!chain.me && !chain.temporary)
}
function go(step, more = {}) {
  change({ step, ...more })
  buttons()
}
function fail(e) {
  const text = chain.explain(e)
  tell("We can't bring that one.", /[.!?]$/.test(text) ? text : text + '.')
}

function describe(c) {
  const more = {
    created: `Its code is ${count(c.size)} bytes long. It can be created on Stellar the same way it was on Ethereum.`,
    setup: `Its code is ${count(c.size)} bytes long. Its setup needs something that is only on Ethereum, so we can copy the code but not the setup.`,
    unpublished: `Its code is ${count(c.size)} bytes long. Nobody has published how it was set up, so we can copy the code but not the setup.`,
  }[c.why ?? c.how]
  const careful = c.pointsAt.length
    ? `It was set up to work with ${c.pointsAt.length === 1 ? 'another contract' : `${c.pointsAt.length} other contracts`} on Ethereum. The parts that need ${c.pointsAt.length === 1 ? 'it' : 'them'} won't work here.`
    : c.front
      ? `The address you gave is only a front door${c.front.name ? ` (${c.front.name})` : ''}. This is the contract behind it.`
      : ''
  tell(c.name ?? 'A contract with no published name', more, careful)
}

async function find(address, button) {
  const mine = ++turn
  all('.picks button').forEach((b) => press(b, b === button))
  $('links').hidden = $('alive').hidden = true
  go('finding', { code: null })
  tell('Looking it up.', 'Reading the contract from Ethereum, and trying it on Stellar.')
  try {
    const c = await chain.rpc('trueport_original', [address])
    if (mine !== turn) return null
    contract = c
    const code = c.starts
      .slice(2)
      .match(/../g)
      .map((b) => parseInt(b, 16))
    building?.begin('found')
    go('found', { code })
    describe(c)
    $('links').hidden = false
    $('on-ethereum').href = `${ON_ETHEREUM}address/${c.address}#code`
    $('on-stellar').hidden = true
    history.replaceState(null, '', '?address=' + c.address)
    return c
  } catch (e) {
    console.warn(e)
    if (mine !== turn) return null
    go('problem')
    fail(e)
    return null
  }
}

/// Compares what is on Stellar with Ethereum, and shows it.
async function show(here, stellar) {
  const r = await chain.rpc('trueport_checkCopy', [contract.address, here])
  copy = here
  building?.begin('created')
  go('created')
  const apart = r.written ? ` Another ${count(r.written)} are its own address and settings, which it writes into itself on every network.` : ''
  if (r.same) tell('Exactly the same code.', `${r.written ? '' : 'All '}${count(r.size - r.written)} bytes match the original on Ethereum, one by one.${apart}`)
  else tell('The code is different.', `${count(r.different)} of ${count(r.size)} bytes don't match. That shouldn't happen, and we'd like to know about it.`)
  if (contract.how === 'copied') write($('end-more'), $('end-more').textContent + ' It starts empty, because its setup stayed on Ethereum.')
  $('on-stellar').hidden = !stellar
  if (stellar) $('on-stellar').href = ON_STELLAR + stellar
  $('says').replaceChildren(
    ...r.says.flatMap(({ name, value }) => [
      Object.assign(document.createElement('dt'), { textContent: name }),
      Object.assign(document.createElement('dd'), { textContent: value }),
    ]),
  )
  write($('copy'), here)
  await offer()
  $('alive').hidden = false
  history.replaceState(null, '', `?address=${contract.address}&copy=${here}${stellar ? '&stellar=' + stellar : ''}`)
}

$('create').onclick = async () => {
  go('creating')
  const says = (text) => tell(contract.name ?? 'Your contract', text)
  try {
    if (!chain.me) await chain.useTemporary()
    const t = await chain.transact({ data: contract.creation }, says)
    says('It is on Stellar. Comparing the two.')
    await show(t.created, t.stellar)
  } catch (e) {
    console.warn(e)
    go('found')
    tell("That didn't work.", chain.explain(e))
  }
}
$('wallet').onclick = async () => {
  try {
    await chain.connect(buttons)
    write($('end-more'), "You're connected. MetaMask will ask you to sign when you create it.")
  } catch (e) {
    write($('end-more'), chain.explain(e))
  }
  buttons()
}
for (const button of all('.picks button'))
  button.onclick = () => {
    $('address').value = button.dataset.address
    find(button.dataset.address, button)
  }
$('ask').onsubmit = (e) => {
  e.preventDefault()
  // a whole Etherscan link works too
  const typed = $('address').value.trim()
  find(typed.match(/0x[0-9a-f]{40}\b/i)?.[0] ?? typed)
}

// Using the copy. The list of what it can do comes from its published source.
let app = null
let made = null // the function that is picked
const field = (name, hint, id) => {
  const label = Object.assign(document.createElement('label'), { textContent: name })
  const input = Object.assign(document.createElement('input'), { type: 'text', placeholder: hint, autocomplete: 'off', spellcheck: false })
  input.id = label.htmlFor = id
  return [label, input]
}
async function offer() {
  const { Interface } = await import('./ethers.mjs')
  app = new Interface(contract.abi)
  const list = app.fragments.filter((f) => f.type === 'function')
  const group = (label, some) => {
    const g = Object.assign(document.createElement('optgroup'), { label })
    g.append(...some.map((f) => new Option(`${f.name}(${f.inputs.map((i) => i.type).join(', ')})`, f.format())))
    return g
  }
  $('which').replaceChildren(
    group(
      'Ask it something',
      list.filter((f) => f.constant),
    ),
    group(
      'Make it do something',
      list.filter((f) => !f.constant),
    ),
  )
  $('use').hidden = !list.length
  write($('answer'), list.length ? '' : 'Nobody has published what this contract can do, so there is nothing to pick from here.')
  if (list.length) pick()
}
function pick() {
  made = app.getFunction($('which').value)
  const inputs = made.inputs.flatMap((i, n) => field(i.name || `Value ${n + 1}`, i.type, 'given' + n))
  if (made.payable) inputs.push(...field('XLM to send with it', '0', 'paying'))
  $('inputs').replaceChildren(...inputs)
  write($('do'), made.constant ? 'Ask' : 'Sign and send')
  write($('answer'), '')
}
$('which').onchange = pick
const plain = (v) => (typeof v === 'object' ? JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x)) : String(v))
const given = (type, text) => {
  if (/\]$|^tuple/.test(type)) return JSON.parse(text)
  return type === 'bool' ? /^(true|yes|1)$/i.test(text) : text
}
function refusal(e) {
  const data = e?.data?.data ?? e?.data
  const known = typeof data === 'string' && data.length > 2 ? app.parseError(data) : null
  if (known) return `It refused: ${known.args.length ? known.args.map(plain).join(', ') : known.name}`
  return /reverted/.test(e?.message ?? '') ? 'It refused, without saying why.' : chain.explain(e)
}
$('use').onsubmit = async (e) => {
  e.preventDefault()
  const say = (text) => write($('answer'), text)
  let data, value
  try {
    data = app.encodeFunctionData(
      made,
      made.inputs.map((i, n) => given(i.type, $('given' + n).value.trim())),
    )
    const { parseEther, toQuantity } = await import('./ethers.mjs')
    value = toQuantity(parseEther($('paying')?.value.trim() || '0'))
  } catch {
    return say("One of the values doesn't fit. The grey text in each box says what kind it needs.")
  }
  $('do').disabled = true
  say(made.constant ? 'Asking the contract on Stellar.' : 'Trying it first.')
  try {
    const call = { to: copy, data, value }
    const output = await chain.rpc('eth_call', [{ ...call, ...(chain.me && { from: chain.me }) }, 'latest'])
    if (made.constant) say(app.decodeFunctionResult(made, output).map(plain).join(', ') || 'It answered with nothing.')
    else {
      if (!chain.me) await chain.useTemporary()
      const { stellar } = await chain.transact(call, say)
      say('Done. ')
      $('answer').append(
        Object.assign(document.createElement('a'), { href: ON_STELLAR + stellar, target: '_blank', rel: 'noopener', textContent: 'See it on Stellar' }),
      )
    }
  } catch (e) {
    console.warn(e)
    say(refusal(e))
  }
  $('do').disabled = false
}

// A link can name a contract, and a copy that is already there.
const asked = new URLSearchParams(location.search)
const address = asked.get('address')?.match(/0x[0-9a-f]{40}\b/i)?.[0]
if (address) {
  $('address').value = address
  const button = all('.picks button').find((b) => b.dataset.address.toLowerCase() === address.toLowerCase())
  const c = await find(address, button)
  const here = asked.get('copy')
  const stellar = asked.get('stellar')
  if (c && /^0x[0-9a-f]{40}$/i.test(here)) await show(here, /^[0-9a-f]{64}$/.test(stellar) ? stellar : null).catch(fail)
}
