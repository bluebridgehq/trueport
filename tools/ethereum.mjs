// Reads a real Ethereum transaction and everything it depended on, from a free public node.
export const NODE = process.env.ETHEREUM_RPC ?? 'https://ethereum-rpc.publicnode.com'

/// An error with a short name, so whoever shows it can choose the words.
export const problem = (why, message) => Object.assign(new Error(message), { why })

async function post(body) {
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(NODE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      })
      if (r.ok) return await r.json()
      const said = await r.text()
      last = problem('node', `The Ethereum node answered ${r.status}`)
      if (/archive/i.test(said)) {
        last = problem('old', 'It is too old for the free Ethereum node, which only keeps recent blocks. Set ETHEREUM_RPC to a node with full history')
        break
      }
    } catch {
      last = problem('node', 'The Ethereum node did not answer')
    }
    await new Promise((done) => setTimeout(done, 500 * 2 ** attempt))
  }
  throw last
}

export async function ask(method, ...params) {
  return (await askAll([[method, params]]))[0]
}

export async function askAll(calls) {
  const answers = []
  for (let i = 0; i < calls.length; i += 40) {
    const part = calls.slice(i, i + 40).map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }))
    const got = await post(part)
    if (!Array.isArray(got)) throw new Error(got.error?.message ?? 'The Ethereum node refused the request')
    for (const a of got.sort((a, b) => a.id - b.id)) {
      if (a.error) throw new Error(`${part[a.id].method}: ${a.error.message}`)
      answers.push(a.result)
    }
  }
  return answers
}

export const pad = (hex, bytes = 32) =>
  '0x' +
  hex
    .slice(2)
    .padStart(bytes * 2, '0')
    .toLowerCase()

// Ethereum's formula for the price of blob space (EIP-4844), with the fraction in force since January 2026.
function blobBaseFee(excess, fraction = 11684671n) {
  let [sum, term, i] = [0n, fraction, 1n]
  while (term > 0n) {
    sum += term
    term = (term * excess) / (fraction * i++)
  }
  return sum / fraction
}

function rulesAt(timestamp) {
  if (timestamp >= 1764798551) return 2
  return timestamp >= 1746612311 ? 1 : 0
}

export async function loadTransaction(hash) {
  const [t, receipt, raw] = await askAll([
    ['eth_getTransactionByHash', [hash]],
    ['eth_getTransactionReceipt', [hash]],
    ['eth_getRawTransactionByHash', [hash]],
  ])
  if (!t) throw problem('unknown', 'No such transaction on Ethereum')
  if (!receipt) throw problem('waiting', 'Ethereum has not finished this one yet')
  if (!['0x0', '0x1', '0x2'].includes(t.type)) throw problem('kind', 'It carries blobs or a temporary smart account, which cannot be replayed yet')
  const block = await ask('eth_getBlockByNumber', t.blockNumber, false)
  return { t, receipt, raw, block }
}

// The state is taken from the end of the block before. Anything an earlier transaction in the
// same block changed is therefore not included, which `simulate` below makes visible.
export async function buildCase({ t, receipt, raw, block }) {
  const before = '0x' + (BigInt(t.blockNumber) - 1n).toString(16)
  const state = { accounts: new Map(), slots: new Map() }
  const touched = await ask('eth_createAccessList', { from: t.from, to: t.to ?? undefined, data: t.input, value: t.value }, before).catch(() => null)
  const wanted = [[t.from], [block.miner]]
  if (t.to) wanted.push([t.to])
  for (const a of touched?.accessList ?? []) wanted.push([a.address], ...a.storageKeys.map((k) => [a.address, k]))
  for (const a of t.accessList ?? []) wanted.push([a.address], ...a.storageKeys.map((k) => [a.address, k]))
  await addState(state, wanted, before)
  return {
    hash: t.hash,
    before,
    block: {
      base_fee: pad(block.baseFeePerGas),
      blob_base_fee: pad('0x' + blobBaseFee(BigInt(block.excessBlobGas ?? 0)).toString(16)),
      chain_id: 1,
      coinbase: block.miner,
      gas_limit: Number(block.gasLimit),
      number: Number(block.number),
      random: block.mixHash,
      rules: rulesAt(Number(block.timestamp)),
      timestamp: Number(block.timestamp),
    },
    raw,
    state,
    expected: { ok: receipt.status === '0x1', gasUsed: Number(receipt.gasUsed), logs: plain(receipt.logs) },
  }
}

export const plain = (logs) => logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data }))

export async function addState(state, wanted, before) {
  let accounts = []
  const slots = []
  for (const [address, key] of wanted) {
    const a = address.toLowerCase()
    if (!state.accounts.has(a) && !accounts.includes(a)) accounts.push(a)
    if (key) slots.push([a, pad(key)])
  }
  while (accounts.length) {
    const got = await askAll(
      accounts.flatMap((a) => [
        ['eth_getBalance', [a, before]],
        ['eth_getTransactionCount', [a, before]],
        ['eth_getCode', [a, before]],
      ]),
    )
    const next = []
    accounts.forEach((a, i) => {
      const [balance, nonce, code] = got.slice(3 * i, 3 * i + 3)
      state.accounts.set(a, { balance: pad(balance), nonce: Number(nonce), code })
      const delegate = code.startsWith('0xef0100') ? '0x' + code.slice(8) : null
      if (delegate && !state.accounts.has(delegate)) next.push(delegate)
    })
    accounts = next
  }
  const fresh = [...new Set(slots.map(([a, k]) => a + ' ' + k))].filter((s) => !state.slots.has(s))
  const values = await askAll(fresh.map((s) => ['eth_getStorageAt', [...s.split(' '), before]]))
  fresh.forEach((s, i) => state.slots.set(s, pad(values[i])))
}

const limited = (next) => async (e) => {
  if (!/limit reached/i.test(e.message)) throw e
  await new Promise((done) => setTimeout(done, 1000))
  return next()
}

const [BLOCKHASH, ISZERO, PUSH1, PUSH32] = [0x40, 0x15, 0x60, 0x7f]
export const LESS_GAS = 17
/// The same code, but every old block hash it asks for is zero, as on Stellar. ISZERO turns a block number into zero
/// and costs LESS_GAS less. Gives nothing back when the code never asks.
export function withoutOldHashes(code) {
  const b = Buffer.from(code.slice(2), 'hex')
  let found = false
  for (let i = 0; i < b.length; i++) {
    if (b[i] === BLOCKHASH) [b[i], found] = [ISZERO, true]
    else if (b[i] >= PUSH1 && b[i] <= PUSH32) i += b[i] - PUSH1 + 1
  }
  return found ? '0x' + b.toString('hex') : null
}

// What Ethereum's own software gets when it runs the transaction from the same starting state.
export async function simulate({ t, block }, before, stateOverrides) {
  const call = { from: t.from, to: t.to ?? undefined, input: t.input, value: t.value, gas: t.gas, nonce: t.nonce }
  if (t.maxFeePerGas) Object.assign(call, { maxFeePerGas: t.maxFeePerGas, maxPriorityFeePerGas: t.maxPriorityFeePerGas })
  else call.gasPrice = t.gasPrice
  if (t.accessList?.length) call.accessList = t.accessList
  const blockOverrides = {
    number: block.number,
    time: block.timestamp,
    gasLimit: block.gasLimit,
    feeRecipient: block.miner,
    prevRandao: block.mixHash,
    baseFeePerGas: block.baseFeePerGas,
  }
  const run = () => ask('eth_simulateV1', { blockStateCalls: [{ blockOverrides, stateOverrides, calls: [call] }], validation: true }, before)
  // Now and then the free node says it reached a limit of its own. That is no answer, and another try may get one.
  const [r] = await run()
    .catch(limited(run))
    .catch(limited(run))
    .catch(limited(() => Promise.reject(problem('node', 'The Ethereum node reached its limit'))))
  const c = r.calls[0]
  return { ok: c.status === '0x1', gasUsed: Number(c.gasUsed), logs: plain(c.logs) }
}
