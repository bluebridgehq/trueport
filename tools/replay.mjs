// Runs a real Ethereum transaction again on Stellar and compares the two results.
//   npm run replay               takes a random one from the last few minutes
//   npm run replay 0x…           takes the one you name
//   npm run replay 5             takes five random ones
import { encodeRlp, keccak256 } from 'ethers'
import { addState, ask as ethereum, buildCase, loadTransaction, simulate } from './ethereum.mjs'
import { ask, bytes, codeIsStored, explorer, fields, hex, list, live, number, send } from './stellar.mjs'

const NOTHING = '0x' + '0'.repeat(64)
const args = process.argv.slice(2)

async function pick(count) {
  const latest = BigInt(await ethereum('eth_blockNumber')) - 4n
  const block = await ethereum('eth_getBlockByNumber', '0x' + latest.toString(16), true)
  const calls = block.transactions.filter((t) => t.input.length >= 10 && ['0x0', '0x1', '0x2'].includes(t.type))
  const taken = []
  while (taken.length < count && calls.length) taken.push(calls.splice(Math.floor(Math.random() * calls.length), 1)[0].hash)
  return taken
}

function replayArguments({ block, raw, state }) {
  const accounts = [...state.accounts].map(([address, a]) =>
    list([bytes(address), bytes(a.balance), number(BigInt(a.nonce), 'u64'), bytes(a.code === '0x' ? NOTHING : keccak256(a.code))]),
  )
  const slots = [...state.slots].map(([s, value]) => list([...s.split(' ').map(bytes), bytes(value)]))
  const surroundings = fields({
    base_fee: bytes(block.base_fee),
    blob_base_fee: bytes(block.blob_base_fee),
    chain_id: number(1n, 'u64'),
    coinbase: bytes(block.coinbase),
    gas_limit: number(BigInt(block.gas_limit), 'u64'),
    number: number(BigInt(block.number), 'u64'),
    random: bytes(block.random),
    rules: number(block.rules, 'u32'),
    timestamp: number(BigInt(block.timestamp), 'u64'),
  })
  return [surroundings, bytes(raw), list(accounts), list(slots)]
}

const stored = new Set()
/// Contract code is kept under its own hash, so each contract is only ever uploaded once, by whoever needs it first.
async function storeCode(state) {
  const codes = new Map([...state.accounts.values()].filter((a) => a.code !== '0x').map((a) => [keccak256(a.code), a.code]))
  const needed = []
  for (const [hash, code] of codes) if (!stored.has(hash) && !(await codeIsStored(hash))) needed.push([hash, code])
  if (needed.length) console.log(`  Copying the code of ${needed.length} contract${needed.length > 1 ? 's' : ''} to Stellar`)
  for (const [, code] of needed) await send('put_code', bytes(code))
  for (const hash of codes.keys()) stored.add(hash)
}

/// Runs it without paying first. If it reads something we did not bring along, fetch that and try again.
async function complete(real, c) {
  for (let i = 0; i < 12; i++) {
    await storeCode(c.state)
    const { missing } = await ask('replay', ...replayArguments(c))
    const wanted = missing.map(([address, key]) => [hex(address), key ? hex(key) : null])
    if (!wanted.length) return
    await addState(c.state, wanted, c.before)
  }
  throw new Error('its starting state could not be completed')
}

const eventsHash = (logs) => keccak256(encodeRlp(logs.map((l) => [l.address, l.topics, l.data])))
const equal = (r, want) => r.ok === want.ok && Number(r.gas_used) === want.gasUsed && hex(r.logs_hash) === eventsHash(want.logs)

function table(want, r) {
  const rows = [
    ['', 'on Ethereum', 'on Stellar'],
    ['Result', want.ok ? 'success' : 'failed', r.ok ? 'success' : 'failed'],
    ['Gas used', want.gasUsed.toLocaleString('en'), Number(r.gas_used).toLocaleString('en')],
    ['Events', String(want.logs.length), String(r.log_count)],
    ['Events hash', eventsHash(want.logs).slice(0, 18) + '…', hex(r.logs_hash).slice(0, 18) + '…'],
  ]
  for (const [a, b, c] of rows) console.log(`  ${a.padEnd(13)}${b.padEnd(22)}${c}`)
}

async function replay(hash) {
  console.log(`\nEthereum transaction ${hash}\n  https://etherscan.io/tx/${hash}`)
  const real = await loadTransaction(hash)
  const c = await buildCase(real)
  const control = () => simulate(real, c.before)
  try {
    await complete(real, c)
  } catch (e) {
    if (!e.code) throw e
    // Refused before it started. Ethereum's own software should refuse it from the same starting state too.
    const also = await control().then(() => null, (x) => x.message)
    console.log(`  Stellar refused it: ${e.message}.`)
    if (also) console.log(`  Ethereum's software refuses it too: ${also}.\n  It needs an earlier transaction from the same block.`)
    return also ? 'depends' : 'different'
  }
  const r = await send('replay', ...replayArguments(c))
  const got = r.value.receipt
  table(c.expected, got)
  console.log(`  ${explorer(r.hash)}\n  Used ${(r.cpu / 4e6).toFixed(1)}% of what one Stellar transaction may use, for ${r.fee.toFixed(4)} XLM`)
  if (equal(got, c.expected)) {
    console.log('  SAME: result, gas and every event match Ethereum exactly')
    return 'same'
  }
  const want = await control().catch(() => null)
  if (want && equal(got, want)) {
    console.log("  An earlier transaction in the same block changed what this one saw. Ethereum's own software,\n  run from the same starting point, gives exactly what Stellar gave.")
    return 'depends'
  }
  console.log('  DIFFERENT from Ethereum')
  return 'different'
}

const isHash = (a) => /^0x[0-9a-f]{64}$/i.test(a)
if (!args.every(isHash) && !(args.length === 1 && /^[1-9]\d?$/.test(args[0]))) {
  console.log('Give it full Ethereum transaction hashes, a number from 1 to 99, or nothing at all')
  process.exit(1)
}
const hashes = args.some(isHash) ? args : await pick(Number(args[0] ?? 1))
console.log(`Replaying on Stellar contract ${live.contract}`)
const results = { same: 0, depends: 0, different: 0, failed: 0 }
for (const hash of hashes) {
  try {
    results[await replay(hash)]++
  } catch (e) {
    results.failed++
    console.log(`  Could not replay it: ${e.message}`)
  }
}
if (hashes.length > 1) {
  console.log(`\n${hashes.length} transactions: ${results.same} the same as Ethereum recorded, ${results.depends} the same as Ethereum's software from the block's start, ${results.different} different, ${results.failed} could not be run`)
}
process.exitCode = results.different || results.failed ? 1 : 0
