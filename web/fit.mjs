// The page that shows whether an Ethereum contract fits in Stellar's transactions.
import { $, ON_ETHEREUM, ON_STELLAR, short, write } from './common.mjs'
import { KNOWN } from './known.mjs'
import { rpc } from './wallet.mjs'

const ASK_EVERY = 1200
const FIRST = 15
const percent = (share) => (share < 0.1 ? (share * 100).toFixed(1) : Math.round(share * 100)) + '%'
const some = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
const largest = (results) => Math.max(0, ...results.map((r) => r.share ?? 0))
const count = (results, kind) => results.filter((r) => r.verdict === kind).length
const el = (tag, props, ...inside) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...inside)
  return e
}
const link = (href, textContent) => el('a', { href, textContent, target: '_blank', rel: 'noopener' })

const SAID = {
  same: 'The same as on Ethereum',
  depends: 'Needs an earlier transaction to give the same answer',
  different: 'Different from Ethereum',
  big: 'Too big for one Stellar transaction',
  kind: 'A kind we can\u2019t run yet',
  'not run': 'Ethereum\u2019s node did not answer in time',
}
const says = (r) => SAID[r.verdict] + (r.share ? `, used ${percent(r.share)}` : '')

/// One dot for each transaction that ran, as far along as the room it needed. Those that are too big sit past the end.
const dots = (results) =>
  results
    .filter((r) => r.share || r.verdict === 'big')
    .map((r) => {
      const dot = el('i', { title: says(r) })
      dot.dataset.went = r.verdict
      dot.style.setProperty('--at', r.verdict === 'big' ? 1.03 : r.share)
      return dot
    })
const row = (r) =>
  el(
    'li',
    {},
    el('span', { textContent: says(r) }),
    el(
      'span',
      { className: 'links' },
      link(`${ON_ETHEREUM}tx/${r.hash}`, 'On Ethereum'),
      ...(r.transaction ? [link(ON_STELLAR + r.transaction, 'On Stellar')] : []),
    ),
  )

function verdict(results) {
  const ran = results.filter((r) => r.share).length
  const [big, wrong] = [count(results, 'big'), count(results, 'different')]
  if (wrong) return ['It does not work the same.', `${some(wrong, 'transaction')} came out different from Ethereum.`]
  if (big && ran) return ['Some of it fits.', `${some(ran, 'transaction')} fitted and ${big} did not.`]
  if (big) return ['It is too big.', 'None of the transactions that can run alone fitted in one Stellar transaction.']
  if (!ran) return ["We couldn't tell.", 'None of the transactions we picked could run. Try again in a few minutes, when there are new ones.']
  const most = largest(results)
  return [most < 0.5 ? 'It fits.' : 'It fits, but it needs a lot of room.', `The largest used ${percent(most)} of what one Stellar transaction can do.`]
}

let turn = 0
function tell(title, more) {
  write($('end'), title)
  write($('end-more'), more)
}
async function check(address) {
  const mine = ++turn
  $('address').value = address
  $('next').hidden = $('lane').hidden = true
  $('ran').replaceChildren()
  $('go').disabled = true
  tell('Looking for its latest transactions.', 'Reading the last fifteen minutes of Ethereum.')
  try {
    let job = await rpc('trueport_fit', [address])
    while (mine === turn) {
      if (job.problem) throw new Error(job.problem.message)
      if (job.place) tell('You are in line.', job.place === 1 ? 'Yours is next.' : `${some(job.place - 1, 'check')} to go before yours.`)
      if (job.picked) {
        $('lane').hidden = false
        $('lane').replaceChildren(...dots(job.results))
        $('ran').replaceChildren(...job.results.map(row))
        tell(`Running ${some(job.picked, 'transaction')} on Stellar.`, `${job.results.length} done.`)
      }
      if (job.step === 'done') {
        const [title, more] = verdict(job.results)
        const how = job.straight ? '' : ' Nobody called it directly just now, so these are ones where another contract used it.'
        tell(title, `${more} We tried ${some(job.results.length, 'transaction')}, picked at random.${how}`)
        $('bring').href = `/bring?address=${address}`
        $('next').hidden = false
        break
      }
      await new Promise((done) => setTimeout(done, ASK_EVERY))
      job = (await rpc('trueport_fitState', [address])) ?? (await rpc('trueport_fit', [address]))
    }
  } catch (e) {
    if (mine === turn) tell("We can't check that one.", /[.!?]$/.test(e.message) ? e.message : e.message + '.')
  } finally {
    if (mine === turn) $('go').disabled = false
  }
}
$('ask').onsubmit = (e) => {
  e.preventDefault()
  const address = $('address').value.trim()
  if (address) check(address)
  else $('address').focus()
}

async function read(file) {
  const [head, ...rows] = (await fetch(file).then((r) => r.text())).trim().split('\n')
  const names = head.split(',')
  return rows.map((line) => Object.fromEntries(line.split(',').map((v, i) => [names[i], v])))
}
const [contracts, all] = await Promise.all([read('popular-contracts.csv'), read('popular.csv')])
for (const r of all) Object.assign(r, { verdict: r.result, share: Number(r.share) || undefined })
for (const c of contracts) {
  c.results = all.filter((r) => r.contract === c.address)
  const [called, what] = KNOWN[c.address] ?? [c.behind || c.name]
  Object.assign(c, { called: called || short(c.address), what: what ?? (called ? short(c.address) : 'No published name') })
}

const clear = contracts.filter((c) => c.results.some((r) => r.share) && !count(c.results, 'big')).length
write(
  $('summary'),
  `We tried ${all.length} transactions from the ${contracts.length} contracts that did the most work on Ethereum in one day. For ${clear} of them, nothing was too big. Each dot is one transaction, and the further right it sits, the more room it needed.`,
)
$('keys').append(
  ...['same', 'depends', 'different', 'big']
    .filter((kind) => count(all, kind))
    .map((kind) => {
      const key = el('span', {}, el('i', {}), `${SAID[kind].replace(' to give the same answer', '')}: ${count(all, kind)}`)
      key.firstChild.dataset.went = kind
      return key
    }),
)
$('lanes').append(
  ...contracts.map((c, i) => {
    const most = largest(c.results)
    const button = el('button', { type: 'button' }, el('b', { textContent: c.called }), el('small', { textContent: `${c.what}, ${c.results.length} tried` }))
    button.onclick = () => {
      check(c.address)
      scrollTo({ top: 0 })
    }
    const room = count(c.results, 'big') ? 'Some too big' : most ? `Up to ${percent(most)}` : c.results.length ? 'None could run' : 'Not used lately'
    return el('li', { hidden: i >= FIRST }, button, el('div', { className: 'lane' }, ...dots(c.results)), el('span', { textContent: room }))
  }),
)
$('every').hidden = contracts.length <= FIRST
write($('every'), `Show all ${contracts.length}`)
$('every').onclick = () => {
  for (const li of $('lanes').children) li.hidden = false
  $('every').hidden = true
  $('lanes').children[FIRST].querySelector('button').focus()
}

const asked = new URLSearchParams(location.search).get('address')
if (asked) check(asked)
