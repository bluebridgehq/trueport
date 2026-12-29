// Saves a replay that is already on Stellar as a test case. Its Stellar transaction holds everything the
// Ethereum one started from, so this works long after Ethereum's free nodes have forgotten it:
// node tools/keep.mjs <Stellar transaction> <folder>
import { writeFileSync } from 'node:fs'
import { Transaction } from 'ethers'
import { rpc, scValToNative } from '@stellar/stellar-sdk'
import { askAll, plain } from './ethereum.mjs'
import { hex, list, bytes, live, server, symbol } from './stellar.mjs'

const [id, folder = 'contract/tests/mainnet'] = process.argv.slice(2)
const t = await server.getTransaction(id)
if (t.status !== 'SUCCESS') throw new Error(`Stellar transaction ${id}: ${t.status}`)
const call = t.envelopeXdr.v1.tx.operations[0].body.invokeHostFunctionOp?.hostFunction.invokeContract
if (String(call?.functionName) !== 'replay') throw new Error('That is not a replay')
const [block, raw, accounts, slots] = call.args.map(scValToNative)

async function code(hash) {
  if (/^0x0+$/.test(hash)) return '0x'
  const entry = await server.getContractData(live.contract, list([symbol('Code'), bytes(hash)]), rpc.Durability.Persistent)
  return hex(scValToNative(entry.val.contractData.val)[0])
}

const { hash } = Transaction.from(hex(raw))
const [receipt] = await askAll([['eth_getTransactionReceipt', [hash]]])
const expected = { ok: receipt.status === '0x1', gasUsed: Number(receipt.gasUsed), logs: plain(receipt.logs) }
const tidy = (v) => (v instanceof Uint8Array ? hex(v) : typeof v === 'bigint' ? Number(v) : v)
const saved = {
  hash,
  block: Object.fromEntries(Object.entries(block).map(([k, v]) => [k, tidy(v)])),
  raw: hex(raw),
  accounts: await Promise.all(
    accounts.map(async ([address, balance, nonce, h]) => ({ address: hex(address), balance: hex(balance), nonce: Number(nonce), code: await code(hex(h)) })),
  ),
  slots: slots.map((s) => s.map(hex)),
  expected,
  control: expected,
}
writeFileSync(`${folder}/${hash}.json`, JSON.stringify(saved))
console.log(`Saved ${hash}`)
