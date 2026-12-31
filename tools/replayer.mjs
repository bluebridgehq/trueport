// Runs a real Ethereum transaction again on Stellar and compares the two results.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { encodeRlp, keccak256 } from 'ethers'
import { LESS_GAS, addState, ask as ethereum, buildCase, loadTransaction, simulate, withoutOldHashes } from './ethereum.mjs'
import { ask, bytes, codeIsStored, fields, hex, list, number, work } from './stellar.mjs'

const NOTHING = '0x' + '0'.repeat(64)
const SAVED = new URL('../contract/tests/mainnet/', import.meta.url)
const TOPICS = {
  payment: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'],
  // Uniswap v2, v3 and v4.
  swap: [
    '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
    '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67',
    '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f',
  ],
}

export const isHash = (a) => /^0x[0-9a-f]{64}$/i.test(a)
export const saved = () => readdirSync(SAVED).flatMap((f) => (f.endsWith('.json') ? [f.slice(0, -5)] : []))

/// Takes random transactions from a block a few seconds old. Blobs and temporary smart accounts cannot be replayed.
export async function recent(count) {
  const latest = BigInt(await ethereum('eth_blockNumber')) - 4n
  const block = await ethereum('eth_getBlockByNumber', '0x' + latest.toString(16), true)
  const calls = block.transactions.filter((t) => t.input.length >= 10 && ['0x0', '0x1', '0x2'].includes(t.type))
  const taken = []
  while (taken.length < count && calls.length) taken.push(calls.splice(Math.floor(Math.random() * calls.length), 1)[0].hash)
  return taken
}

/// A saved transaction brings everything it started from. Any other is put together from a public Ethereum node.
async function load(hash) {
  const file = new URL(`${hash.toLowerCase()}.json`, SAVED)
  if (existsSync(file)) {
    const { block, raw, accounts, slots, expected, control } = JSON.parse(readFileSync(file))
    const state = {
      accounts: new Map(accounts.map(({ address, ...a }) => [address.toLowerCase(), a])),
      slots: new Map(slots.map(([address, key, value]) => [`${address.toLowerCase()} ${key}`, value])),
    }
    return { block, raw, state, expected, control: async () => control }
  }
  const real = await loadTransaction(hash)
  const c = await buildCase(real)
  return { ...c, control: (overrides) => simulate(real, c.before, overrides) }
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
async function storeCode(state, tell) {
  const codes = new Map([...state.accounts.values()].filter((a) => a.code !== '0x').map((a) => [keccak256(a.code), a.code]))
  const unsure = [...codes.keys()].filter((hash) => !stored.has(hash))
  const there = await Promise.all(unsure.map(codeIsStored))
  const needed = unsure.filter((_, i) => !there[i])
  if (needed.length) tell('copying', needed.length)
  await Promise.all(needed.map((hash) => work('put_code', bytes(codes.get(hash)))))
  for (const hash of codes.keys()) stored.add(hash)
}

/// Runs it without paying first. If it reads something we did not bring along, fetch that and try again.
async function complete(c, tell) {
  for (let i = 0; i < 12; i++) {
    await storeCode(c.state, tell)
    const { missing } = await ask('replay', ...replayArguments(c))
    const wanted = missing.map(([address, key]) => [hex(address), key ? hex(key) : null])
    if (!wanted.length) return
    await addState(c.state, wanted, c.before)
  }
  throw new Error('its starting state could not be completed')
}

const eventsHash = (logs) => keccak256(encodeRlp(logs.map((l) => [l.address, l.topics, l.data])))
const summary = ({ ok, gasUsed, logs }) => ({ ok, gas: gasUsed, events: logs.length, eventsHash: eventsHash(logs) })

/// True when old block hashes explain the whole difference: without them, Ethereum's own software gives Stellar's answer.
async function onlyOldHashes(c, stellar) {
  const changed = [...c.state.accounts].flatMap(([address, a]) => {
    const code = withoutOldHashes(a.code)
    return code ? [[address, { code }]] : []
  })
  if (!changed.length) return false
  const { gasUsed, ...rest } = await c.control(Object.fromEntries(changed))
  const less = stellar.gas - gasUsed
  return less > 0 && less % LESS_GAS === 0 && equal(stellar, summary({ ...rest, gasUsed: stellar.gas }))
}

const equal = (a, b) => ['ok', 'gas', 'events', 'eventsHash'].every((k) => a[k] === b[k])

/// Replays one transaction. The verdict is `same`, `depends` (it needs an earlier transaction from its block, and
/// Ethereum's own software agrees with Stellar) or `different`, with `oldHash` when that is why. `tell` hears about each step.
export async function replay(hash, tell = () => {}) {
  tell('reading')
  const c = await load(hash)
  const count = (kind) => c.expected.logs.filter((l) => TOPICS[kind].includes(l.topics[0])).length
  const result = {
    hash,
    swaps: count('swap'),
    payments: count('payment'),
    contracts: [...c.state.accounts.values()].filter((a) => a.code !== '0x').length,
    ethereum: summary(c.expected),
  }
  // Only Ethereum refusing the transaction counts as an answer. A node that is busy or has forgotten the block proves nothing.
  const control = () =>
    c.control().catch((x) => {
      if (x.why || !/nonce|funds/i.test(x.message)) throw x
      return { problem: x.message }
    })
  try {
    await complete(c, tell)
  } catch (e) {
    if (!e.code) throw e
    // Refused before it started. Ethereum's own software should refuse it from the same starting state too.
    const { problem } = await control()
    return { ...result, verdict: problem ? 'depends' : 'different', refused: { stellar: e.message, ethereum: problem } }
  }
  tell('running')
  const r = await work('replay', ...replayArguments(c))
  const got = r.value.receipt
  const stellar = { ok: got.ok, gas: Number(got.gas_used), events: Number(got.log_count), eventsHash: hex(got.logs_hash) }
  Object.assign(result, { stellar, transaction: r.hash, fee: r.fee, share: r.cpu / 4e8 })
  if (equal(stellar, result.ethereum)) return { ...result, verdict: 'same' }
  const want = await control()
  if (want.logs && equal(stellar, summary(want))) return { ...result, verdict: 'depends' }
  return { ...result, verdict: 'different', oldHash: await onlyOldHashes(c, stellar).catch(() => false) }
}

/// The same, but it waits when the free Ethereum node turns us away, which says nothing about the transaction.
export async function patiently(hash, most = 8) {
  for (let tries = 1; ; tries++) {
    try {
      return await replay(hash)
    } catch (e) {
      if (['big', 'kind'].includes(e.why)) return { verdict: e.why }
      if (tries === most || e.why === 'old') return { verdict: 'not run', problem: e.message }
      await new Promise((done) => setTimeout(done, 5000 * tries))
    }
  }
}
