export const SAMPLES = {
  MetaMask: {
    code: `await ethereum.request({
  method: 'wallet_addEthereumChain',
  params: [{
    chainId: '0x778f87',
    chainName: 'Trueport on Stellar testnet',
    nativeCurrency: { name: 'XLM', symbol: 'XLM', decimals: 18 },
    rpcUrls: ['{address}']
  }]
})`,
    says: 'A site can add the network with this. MetaMask asks the person first.',
  },
  ethers: {
    code: `import { Contract, JsonRpcProvider } from 'ethers'

const stellar = new JsonRpcProvider('{address}')
const uniswap = new Contract(
  '0x26e45612ce66a301c0b4437b33e6c32a733f7ee0',
  ['function getAmountsOut(uint, address[]) view returns (uint[])'],
  stellar)
const XLM = '0x0b1d868f05c5193ca1c6ebed85feaec1b96a8636'
const USDC = '0xa01e13028c2320d9db67265611f7ac8ad7289a11'
console.log(await uniswap.getAmountsOut(10n ** 19n, [XLM, USDC]))`,
    says: 'This asks the Uniswap on Stellar what 10 XLM is worth in USDC.',
  },
  Foundry: {
    code: `# create a contract from its compiled code
cast send --create $(cat MyApp.bin) \\
  --rpc-url {address} \\
  --private-key $KEY --legacy --gas-price 0

# then read from it
cast call <its address> "name()(string)" \\
  --rpc-url {address}`,
    says: 'Use cast to create contracts. The forge create command has not been tested yet.',
  },
}
