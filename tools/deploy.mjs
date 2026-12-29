// Puts a new copy of the contract on Stellar's test network: node tools/deploy.mjs
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Address, Asset, Networks, Operation, hash } from '@stellar/stellar-sdk'
import { ask, explorer, live, payer, record, submit, who } from './stellar.mjs'

const wasm = readFileSync(new URL('../contract/target/wasm32v1-none/release/verbatim.wasm', import.meta.url))
const wasmHash = hash(wasm)
const xlm = Asset.native().contractId(Networks.TESTNET)
const key = await payer()
const upload = await submit(Operation.uploadContractWasm({ wasm }))
console.log(`Uploaded ${wasm.length} bytes for ${upload.fee} XLM: ${explorer(upload.hash)}`)
const create = await submit(
  Operation.createCustomContract({ address: Address.fromString(key.publicKey()), wasmHash, salt: randomBytes(32), constructorArgs: [who(xlm)] }),
)
for (const old of Object.keys(live)) delete live[old]
record({ network: 'testnet', chainId: 7835527, contract: create.value, wasmHash: Buffer.from(wasmHash).toString('hex'), created: create.hash, xlm })
console.log(`Contract ${live.contract}: ${explorer(create.hash)}`)
console.log('Your Ethereum address there:', '0x' + Buffer.from(await ask('address_of', who(key.publicKey()))).toString('hex'))
