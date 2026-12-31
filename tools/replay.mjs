// Runs real Ethereum transactions again on Stellar and compares the two results.
//   npm run replay               takes a random one from the last few minutes
//   npm run replay 0x…           takes the one you name
//   npm run replay 5             takes five random ones
//   npm run replay saved         takes one of those saved in contract/tests/mainnet, which never expire
//   npm run replay all           takes every saved one, four at a time
import { explorer, live } from './stellar.mjs'
import { isHash, recent, replay, saved } from './replayer.mjs'

const args = process.argv.slice(2)

function table({ ethereum: a, stellar: b }) {
  const rows = [
    ['', 'on Ethereum', 'on Stellar'],
    ['Result', ...[a, b].map((r) => (r.ok ? 'success' : 'failed'))],
    ['Gas used', ...[a, b].map((r) => r.gas.toLocaleString('en'))],
    ['Events', ...[a, b].map((r) => String(r.events))],
    ['Events hash', ...[a, b].map((r) => r.eventsHash.slice(0, 18) + '…')],
  ]
  for (const [name, left, right] of rows) console.log(`  ${name.padEnd(13)}${left.padEnd(22)}${right}`)
}

function tell(step, count) {
  if (step === 'copying') console.log(`  Copying the code of ${count} contract${count > 1 ? 's' : ''} to Stellar`)
}

async function show(hash) {
  console.log(`\nEthereum transaction ${hash}\n  https://etherscan.io/tx/${hash}`)
  const r = await replay(hash, tell)
  if (r.refused) {
    console.log(`  Stellar refused it: ${r.refused.stellar}.`)
    if (r.refused.ethereum) console.log(`  Ethereum's software refuses it too: ${r.refused.ethereum}.\n  It needs an earlier transaction from the same block.`)
    return r.verdict
  }
  table(r)
  console.log(`  ${explorer(r.transaction)}\n  Used ${(r.share * 100).toFixed(1)}% of what one Stellar transaction may use, for ${r.fee.toFixed(4)} XLM`)
  if (r.verdict === 'same') console.log('  SAME: result, gas and every event match Ethereum exactly')
  else if (r.verdict === 'depends')
    console.log(
      "  An earlier transaction in the same block changed what this one saw. Ethereum's own software,\n  run from the same starting point, gives exactly what Stellar gave.",
    )
  else console.log('  DIFFERENT from Ethereum')
  if (r.oldHash)
    console.log(
      "  It reads an old block hash, which Stellar does not show to contracts. This is a known limit, listed in the README.\n  With that hash left out, Ethereum's own software gives exactly what Stellar gave.",
    )
  return r.verdict
}

async function brief(hash) {
  const { verdict, transaction, ethereum } = await replay(hash)
  const says = { same: 'SAME', depends: 'NEEDS AN EARLIER ONE', different: 'DIFFERENT' }[verdict]
  console.log(`${hash.slice(0, 12)}…  ${says.padEnd(6)}${ethereum.gas.toLocaleString('en').padStart(10)} gas  ${transaction ? explorer(transaction) : ''}`)
  return verdict
}

const kept = saved()
const all = args[0] === 'all' && args.length === 1
const random = () => [kept[Math.floor(Math.random() * kept.length)]]
let hashes
if (all) hashes = kept
else if (args[0] === 'saved' && args.length === 1) hashes = random()
else if (args.length && args.every(isHash)) hashes = args
else if (!args.length || (args.length === 1 && /^[1-9]\d?$/.test(args[0]))) hashes = await recent(Number(args[0] ?? 1))
else {
  console.log('Give it full Ethereum transaction hashes, a number from 1 to 99, the word saved, the word all, or nothing')
  process.exit(1)
}
console.log(`Replaying on Stellar contract ${live.contract}`)
const results = { same: 0, depends: 0, different: 0, failed: 0 }
const left = [...hashes]
async function next() {
  for (let hash; (hash = left.shift());) {
    try {
      results[await (all ? brief : show)(hash)]++
    } catch (e) {
      results.failed++
      console.log(`${all ? hash.slice(0, 12) + '…' : ' '} Could not replay it: ${e.message}`)
    }
  }
}
await Promise.all(Array.from({ length: all ? 4 : 1 }, next))
if (hashes.length > 1) {
  console.log(
    `\n${hashes.length} transactions: ${results.same} the same as Ethereum recorded, ${results.depends} the same as Ethereum's software from the block's start, ${results.different} different, ${results.failed} could not be run`,
  )
}
process.exitCode = results.different || results.failed ? 1 : 0
