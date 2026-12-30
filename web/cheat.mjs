// The page where people try to get money out of a wallet that never agreed to it.
import { $, ON_STELLAR, all, building, calm, openRooms, press, short, write } from './common.mjs'
import * as chain from './wallet.mjs'

const { wallet, shop, payment, forEthereum, paid } = chain.live.challenge
const state = { step: 'idle', altered: false } // idle, asking, refused or accepted
const change = openRooms(state)
const you = '0x' + [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, '0')).join('')
const NETWORKS = { 1: 'Ethereum', [chain.live.chainId]: 'Trueport, on Stellar' }
const ethers = import('./ethers.mjs')

/// The same payment with one of its fields changed, and the old signature left on it.
async function altered(field, value) {
  const { decodeRlp, encodeRlp } = await ethers
  const fields = decodeRlp('0x' + payment.slice(4))
  fields[field] = value
  return '0x02' + encodeRlp(fields).slice(2)
}
const TO = 5
const AMOUNT = 6
const TRICKS = {
  more: async () => altered(AMOUNT, (await ethers).toBeHex((await ethers).parseEther('90'))),
  me: () => altered(TO, you),
  twice: () => payment,
  elsewhere: () => forEthereum,
}

async function read(raw) {
  const { Transaction, formatEther } = await ethers
  try {
    const t = Transaction.from(raw)
    return {
      to: t.to?.toLowerCase(),
      amount: formatEther(t.value).replace(/\.0$/, ''),
      number: t.nonce,
      network: Number(t.chainId),
      signer: t.from?.toLowerCase(),
    }
  } catch {
    return null
  }
}
const named = (a) => ({ [shop.toLowerCase()]: `The shop, ${short(shop)}`, [you]: `You, ${short(you)}` })[a] ?? (a ? short(a) : 'Nobody')
const ROWS = {
  Pays: (p) => `${p.amount} XLM`,
  To: (p) => named(p.to),
  'Payment number': (p) => String(p.number + 1),
  Network: (p) => NETWORKS[p.network] ?? `Number ${p.network}`,
  'Signature fits': (p) => (p.signer === wallet.toLowerCase() ? `The wallet, ${short(wallet)}` : p.signer ? `A stranger, ${short(p.signer)}` : 'Nobody'),
}
let first
/// Shows what a payment says, and marks what is different from the one that was signed.
function lay(p) {
  $('slip').replaceChildren(
    ...Object.entries(ROWS).map(([name, show]) => {
      const row = document.createElement('tr')
      const [now, was] = [p ? show(p) : 'Can’t be read', show(first)]
      row.append(
        Object.assign(document.createElement('th'), { scope: 'row', textContent: name }),
        Object.assign(document.createElement('td'), { textContent: now }),
      )
      if (now !== was) {
        row.className = 'changed'
        row.lastChild.append(Object.assign(document.createElement('small'), { textContent: `It was ${was}` }))
      }
      return row
    }),
  )
}

const REASONS = {
  0: () => 'There is no real signature in it any more, so the contract has nobody to take the money from.',
  1: () => "It isn't a payment any more. The contract can't read it.",
  2: () => 'It was signed for another network. The network is part of what was signed, so it is worth nothing on Stellar.',
  3: (p) =>
    p.signer === wallet.toLowerCase()
      ? 'That payment was already used. The contract crosses off each number, so it only works once.'
      : `Its number doesn't fit. The signature also points to someone else now, ${short(p.signer)}.`,
  4: (p) => `The signature fits the first version and nothing else. With this change it points to a stranger, ${short(p.signer)}, who has no money.`,
  5: () => 'It allows too little work to be done, so the contract stops before it starts.',
  6: () => 'The fees in it make no sense, so the contract stops before it starts.',
}
async function balance() {
  const held = Number(BigInt(await chain.rpc('eth_getBalance', [wallet, 'latest']))) / 1e18
  const text = held.toLocaleString('en-US', { maximumFractionDigits: 2 })
  write($('holds'), text)
  write($('behind'), `${text} XLM left`)
  return text
}

let turn = 0
async function send(raw, button) {
  const mine = ++turn
  all('.picks button').forEach((b) => press(b, b === button))
  const p = await read(raw)
  if (mine !== turn) return
  lay(p)
  $('raw').value = raw
  const same = raw === payment
  write(
    $('letter'),
    !p
      ? 'Unreadable'
      : same
        ? '10 XLM, used again'
        : p.network === 1
          ? 'Signed for Ethereum'
          : `${p.amount} XLM to ${p.to === you ? 'you' : p.to === shop.toLowerCase() ? 'the shop' : 'someone'}`,
  )
  change({ step: 'asking', altered: !same && raw !== forEthereum })
  write($('end'), 'Asking the contract.')
  write($('end-more'), 'Your version is on its way to Stellar.')
  try {
    const [r] = await Promise.all([chain.rpc('trueport_attempt', [raw]), calm.matches ? null : chain.sleep(900)])
    const left = await balance()
    if (mine !== turn) return
    building?.begin('tried')
    change({ step: r.accepted ? 'accepted' : 'refused' })
    if (r.accepted) {
      write($('end'), 'That one is real.')
      return write($('end-more'), `${short(r.signer)} signed exactly this, so the contract would do it. That isn't cheating, it's their own payment.`)
    }
    write($('end'), 'Refused.')
    write($('end-more'), `${(REASONS[p || r.code < 3 ? r.code : 1] ?? REASONS[0])(p)} The wallet still has ${left} XLM.`)
  } catch (e) {
    console.warn(e)
    if (mine !== turn) return
    change({ step: 'idle' })
    write($('end'), "We couldn't ask.")
    write($('end-more'), chain.explain(e))
  }
}

$('paid').href = ON_STELLAR + paid
$('raw').value = payment
all('.address').forEach((el) => write(el, location.origin))
for (const button of all('[data-trick]')) button.onclick = async () => send(await TRICKS[button.dataset.trick](), button)
$('hand').onsubmit = (e) => {
  e.preventDefault()
  send($('raw').value.trim().toLowerCase())
}
$('raw').oninput = async (e) => lay(await read(e.target.value.trim()))

first = await read(payment)
lay(first)
balance().catch((e) => console.warn(e))
