// Makes the wallet that visitors of the page try to rob: node tools/challenge.mjs
// It holds 100 test XLM, signs one payment of 10 XLM and one meant for Ethereum, and then its key is gone.
import { Wallet, parseEther } from 'ethers'
import { bytes, courier, explorer, hex, live, number, payer, record, send, who } from './stellar.mjs'

const [wallet, shop] = [Wallet.createRandom(), Wallet.createRandom()]
const sign = (chainId) =>
  wallet.signTransaction({
    type: 2,
    chainId,
    nonce: 0,
    to: shop.address,
    value: parseEther('10'),
    gasLimit: 21_000,
    maxFeePerGas: 0,
    maxPriorityFeePerGas: 0,
  })
const [payment, forEthereum] = [await sign(live.chainId), await sign(1)]
await send('deposit', who((await payer()).publicKey()), who(live.xlm), bytes(wallet.address), number(100n * 10_000_000n, 'i128'))
const paid = await courier(wallet.address, 'execute', bytes(payment), bytes('0x' + '0'.repeat(40)))
if (!paid.value.ok || hex(paid.value.from) !== wallet.address.toLowerCase()) throw new Error('the payment did not go through')
record({ challenge: { wallet: wallet.address, shop: shop.address, payment, forEthereum, paid: paid.hash } })
console.log(`${wallet.address} paid 10 XLM and holds 90\n   ${explorer(paid.hash)}`)
