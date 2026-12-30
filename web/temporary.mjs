// A small stand in for MetaMask, for test money only. It signs real Ethereum transactions with a key made in this tab.
import { Wallet } from './ethers.mjs'

const KEPT = 'trueport temporary wallet'

function keptOrNew() {
  try {
    const key = sessionStorage.getItem(KEPT)
    if (key) return new Wallet(key)
    const fresh = Wallet.createRandom()
    sessionStorage.setItem(KEPT, fresh.privateKey)
    return fresh
  } catch {
    return Wallet.createRandom()
  }
}

export function makeWallet(rpc, chainId) {
  const wallet = keptOrNew()
  const methods = {
    eth_chainId: () => chainId,
    eth_accounts: () => [wallet.address],
    wallet_requestPermissions: () => null,
    eth_call: (params) => rpc('eth_call', params),
    async eth_sendTransaction([t]) {
      const [nonce, gasLimit] = await Promise.all([rpc('eth_getTransactionCount', [wallet.address, 'pending']), rpc('eth_estimateGas', [t])])
      const fees = { maxFeePerGas: 0, maxPriorityFeePerGas: 0 }
      const raw = await wallet.signTransaction({ type: 2, to: t.to, value: t.value, data: t.data, nonce: Number(nonce), gasLimit, chainId, ...fees })
      return rpc('eth_sendRawTransaction', [raw])
    },
  }
  return { request: async ({ method, params }) => methods[method](params) }
}
