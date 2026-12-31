// The original Uniswap V2: where it lives on Ethereum, and how to read the copy on Stellar.
import { Interface } from 'ethers'
import { Asset, xdr } from '@stellar/stellar-sdk'
import { ask as ethereum } from './ethereum.mjs'
import { ask, bytes, hex, maybe, who, word } from './stellar.mjs'

/// The transaction that created each contract on Ethereum, and its address there.
export const ORIGINAL = {
  weth: { tx: '0xb95343413e459a0f97461812111254163ae53467855c0d73e0f1e7c5b8442fa3', home: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' },
  factory: { tx: '0xc31d7e7e85cab1d38ce1b8ac17e821ccd47dbde00f9d57f2bd8613bff9428396', home: '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f' },
  router: { tx: '0x4fc1580e7f66c58b7c26881cce0aab9c3509afe6e507527f30566fbf8039bcd0', home: '0x7a250d5630b4cf539739df2c5dacb4c659f2488d' },
}

export const app = new Interface([
  'function getPair(address, address) view returns (address)',
  'function balanceOf(address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function latestRoundData() view returns (uint80, int256 answer, uint256, uint256, uint80)',
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function getAmountsOut(uint256, address[]) view returns (uint256[] amounts)',
  'function addLiquidityETH(address, uint256, uint256, uint256, address, uint256) payable returns (uint256, uint256, uint256)',
  'function addLiquidity(address, address, uint256, uint256, uint256, uint256, address, uint256) returns (uint256, uint256, uint256)',
  'function getAmountsIn(uint256, address[]) view returns (uint256[] amounts)',
  'function swapETHForExactTokens(uint256, address[], address, uint256) payable returns (uint256[] amounts)',
  'function swapExactETHForTokens(uint256, address[], address, uint256) payable returns (uint256[] amounts)',
  'function swapExactTokensForETH(uint256, uint256, address[], address, uint256) returns (uint256[] amounts)',
  'function withdraw(string, uint256)',
])

/// Test USDC, issued on Stellar by Circle.
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')
/// How Stellar's Reflector price feed names XLM.
export const XLM_PRICE = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])

const NOBODY = '0x' + '0'.repeat(40)
export const soon = () => Math.floor(Date.now() / 1000) + 1200

/// Asks one of the Ethereum contracts something. Nothing is paid and nothing is saved.
export async function read(to, name, ...args) {
  const r = await ask('view', bytes(NOBODY), maybe(to), word(0), bytes(app.encodeFunctionData(name, args)))
  if (!r.ok) throw new Error(`${name} was refused by the Ethereum contract`)
  return app.decodeFunctionResult(name, hex(r.output))
}

/// Calls a contract as the Ethereum address that belongs to a Stellar account.
export async function act(send, key, what, to, value, data) {
  const r = await send('call', who(key.publicKey()), maybe(to), word(value), bytes(data))
  if (!r.value.ok) throw new Error(`${what}: refused by the Ethereum contract (${hex(r.value.output)})`)
  return r
}

/// Checks that a contract holds the same code on both networks, and returns its size. The router also carries
/// the two addresses it was created with, so those are swapped for ours before comparing.
export async function sameCode(name, ours, home = ORIGINAL[name].home) {
  let there = (await ethereum('eth_getCode', home, 'latest')).toLowerCase()
  if (name === 'router') for (const given of ['factory', 'weth']) there = there.replaceAll(ORIGINAL[given].home.slice(2), ours[given].slice(2))
  const here = hex(await ask('code', bytes(ours[name])))
  if (here !== there || here === '0x') throw new Error(`${name} is not the same code as on Ethereum`)
  return here.length / 2 - 1
}
