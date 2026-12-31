# Evidence

Everything here is on Stellar's public test network and can be checked without trusting us. Add a
transaction hash to `https://stellar.expert/explorer/testnet/tx/` to see it. `npm run prove` checks the main
claims again, live, in about a minute.

## The contract

`CB5ARLJBORDXQJV3HFMDXQTJAW7GRW3VZEV6R2BMT4RDLGRWDKEGNZXA`

| What | Stellar transaction |
| --- | --- |
| Code uploaded | `ba11ab1a17f5149826d5332f81d6c099ff14103ff2a6bbb951f132788bc272b3` |
| Contract created | `f92713252377d6618f1aeb05c73eb65255266cb2a107e4b6cc45e365320ecfcc` |

Building this repository gives exactly the code that is live, byte for byte. Its SHA-256 is
`20a0aa8954fb127aa00e291191bee6c954ffa12d59f263b0e908bdb17b4465d8`, and GitHub builds and compares it on every push.

## The original Uniswap

Each contract was created on Stellar by sending the same bytes that created it on Ethereum. Only the
addresses given at creation differ, because they point at the copies on Stellar.

| Contract | Created on Ethereum | Created on Stellar | Resulting code |
| --- | --- | --- | --- |
| WETH9 | `0xb95343413e459a0f97461812111254163ae53467855c0d73e0f1e7c5b8442fa3` | `937812ae137dfe784296a588d904a4cb21a0137adf8e8875e61597eb13321c5e` | 3,124 bytes, identical |
| Uniswap V2 Factory | `0xc31d7e7e85cab1d38ce1b8ac17e821ccd47dbde00f9d57f2bd8613bff9428396` | `06788507890656e4838220b05d74d84acedea6a47328871e0f201f520a80067e` | 13,859 bytes, identical |
| Uniswap V2 Router | `0x4fc1580e7f66c58b7c26881cce0aab9c3509afe6e507527f30566fbf8039bcd0` | `42fd4dc1d014f893ebf99f8fa9fd9bc6ba40640bf1c0fd375a9b1f5c4f6f5623` | 21,943 bytes, identical apart from the two addresses |

| What happened | Stellar transaction |
| --- | --- |
| XLM and USDC pool opened, at the price from Stellar's Reflector feed | `2f09eb84ab851b85082602324b922a0afb5b829ace64275f5a8adefcbca1d2e1` |
| 10 XLM traded for 1.0989703 USDC by a Stellar account | `a6651b22875c84b45300a484ecd353fe825486cd70c9df526c83f1841bd43146` |
| That USDC sent out to the ordinary Stellar account | `964d5cf5b65950cc01f99f5838a6a2751a0e3b758a83b985ccee060eb2babd4e` |
| 10 XLM traded for 1.0412 USDC, signed with an Ethereum key in the wallet page | `64e5eb1024b9f9bee02c4fe8f17e937452ea77e7ba3d0b0c26fa484a437cf1bf` |
| Uniswap allowed to take 1.9479 USDC, signed with an Ethereum key in the wallet page | `0807adc99e5c5c090b2eea839a63b53fbde521d50195d33ca5f6f44730191dc7` |
| That USDC traded back for 17.62 XLM | `3f8010546405177ebec32ca1d760d2a39db72201f634a8603d1b39fb347724fb` |
| The pool brought back from 0.0868 to 0.1095, the real price, by an account of ours | `4c0119f06daf070545c842f2a326ef04b171695c221cdeb3f6813f345375fb0c` |
| 20,000 XLM and as much USDC added to the pool, so that one trade moves its price less | `e0065284a7c8902bb4688cd15f0af33d0892c74f24252c56cdd060d98307f527` |

## The original Liquity

People lock XLM and borrow dollars. Each of the 17 contracts was created on Stellar by sending the bytes that created it on
Ethereum. Together they are 102,765 bytes. All of them are identical, apart from 506 bytes that three of the contracts write into
themselves when they are created, such as the time and the addresses they were given.

| Contract | On Ethereum | On Stellar | Created on Stellar | Bytes |
| --- | --- | --- | --- | --- |
| ActivePool | `0xDf9Eb223bAFBE5c5271415C75aeCD68C21fE3D7F` | `0x732f3e3286b30f26762d25a07864dc09039d6fb8` | `13194fa6a048cddd7ea123a66df596fc7141e65b334f63cb94ba0859d1738468` | 3,005 |
| BorrowerOperations | `0x24179CD81c9e782A4096035f7eC97fB8B783e007` | `0x49aaa7d0a3a4fc99c5872975c4284003a230397b` | `880242596f553d3f2658bda85966a476b5f8838622cecdd023ea31e06ba04c86` | 14,129 |
| TroveManager | `0xA39739EF8b0231DbFA0DcdA07d7e29faAbCf4bb2` | `0x50c60e985b951e8915ed06c98a285e9b32644e03` | `33eaeef2c7dd5e35a047d71c86df757b99a325d98ab0e3524164b6488f0aebb8` | 23,163 |
| CollSurplusPool | `0x3D32e8b97Ed5881324241Cf03b2DA5E2EBcE5521` | `0x808509c5303fe2aac635b7ccedea55783c06cccb` | `cf86dc482f3104c9bce5f55b83765a78e22e0133d6a1085d1b44ab76584d3608` | 2,874 |
| CommunityIssuance | `0xD8c9D9071123a059C6E0A945cF0e0c82b508d816` | `0x325c61383977d443002c0488f043e5fd2110c6b4` | `a0d9eb159c49b64eeed187b3b7acb5da8dbcfb55a8d4d960c3aa066428c9e25b` | 2,892 |
| DefaultPool | `0x896a3F03176f05CFbb4f006BfCd8723F2B0D741C` | `0x6699512bf54a007ed6249988a9f2ddea15f6c181` | `a1c9c79e2a36a482f34bb873f2b1a124ea2daf01b332738e32ecc264269e672e` | 2,456 |
| HintHelpers | `0xE84251b93D9524E0d2e621Ba7dc7cb3579F997C0` | `0x9934a15d45a863bfc935893b5da1c8432df85556` | `8f59620ae28388b3cca3e228fb3e9b2f8100d35ee667f47187a4df8c8e1d2162` | 5,207 |
| LockupContractFactory | `0x2eBeF24dA09489218Ba2BECb01867F6DaAeDcD4B` | `0xc173faf60a74673c3a500b19d39b214b71e4ae27` | `b1e7045c69a3e88c50642bb6910a36b05706431526dee4aeab9b502010d4ec52` | 3,340 |
| LqtyStaking | `0x4f9Fbb3f1E99B56e0Fe2892e623Ed36A76Fc605d` | `0x72d474fb2bf8ab6531601c43f781769b5b4973cc` | `307c95e7439f6479f7d61138c62750cc48fface1ec77ba3250881bf2175380e7` | 5,406 |
| PriceFeed | `0x4c517D4e2C851CA76d7eC94B805269Df0f2201De` | `0x87f1766e60b7fbf9b943496f752e6bded061c95d` | `4ec2327b1d041cfc695d816b3bca8700eca9d1c2050c922f76914ef170e962e6` | 4,582 |
| SortedTroves | `0x8FdD3fbFEb32b28fb73555518f8b361bCeA741A6` | `0x3e93f73e472e081b4a160ddcc666ecb93c23024b` | `09af246fe58f3e2547137813b7eb1bf0b84460d9a4b4c3c751fdc22997550213` | 6,350 |
| StabilityPool | `0x66017D22b0f8556afDd19FC67041899Eb65a21bb` | `0xedeb926e14d57b61db2c2dba492f124ea237b327` | `fef0b99756fae14df6e9d92adc9393dbb8406ae7f28c270f710c606ee3dcfdf8` | 14,628 |
| GasPool | `0x9555b042F969E561855e5F28cB1230819149A8d9` | `0x2d0503418cef5501db14dc1d9e3aa5bee0627aab` | `c25294d8633205a36e7a12150d94ff0ebf6c950755c6c5e687db8d0e8e892e40` | 63 |
| LusdToken | `0x5f98805A4E8be255a32880FDeC7F6728C6568bA0` | `0xdd6fb7f2a99dbba13fe25cd47240387f09255813` | `2299eb0a0747fbdba5c50df2451d8469ffa67ba6976c9a075577e5d38ba741a7` | 5,297 |
| LqtyToken | `0x6DEA81C8171D0bA574754EF6F8b412F2Ed88c54D` | `0xbee81689d9707f43a136e387001dba70f13bed28` | `bf9634fbce787d4b38749437b2c196b2e62db19ff8c3d56efcfde5f8f10de4d8` | 5,621 |
| Tellor | `0xAd430500ECDa11E38C9bCB08a702274b94641112` | `0x7f99676afe643109554e2893c3c29a679c341182` | `8dc52ee620d1e8653a155e3ec25e66b488b789075f2ff4c10d41e1620f305b10` | 893 |
| MultiTroveGetter | `0xFc92d0E9Fa35df17E3A6d9F40716ca2cE749922B` | `0xaae591385f4384ab47682c353a0ea42ba0fbd45c` | `77226dc9613eb3ee541738128af3206b4bd2d2aaed83e747fccc480faa987ba3` | 2,859 |

`node tools/liquity.mjs setup` did this. It also makes the 12 calls that join them up, as Liquity's authors did in 2021, and
after that nobody can change them. `deployment.json` has those transactions. We ran the command a second time from nothing, with
another account, and it worked there too.

| What happened | Stellar transaction |
| --- | --- |
| 30,500 XLM locked and 1,800 dollars borrowed, signed with an Ethereum key on the page | `3c156a1db730d0aab32d90aa7118df0b6108b551b8961302717398a969a536db` |
| The 9 dollars for the fee bought on Uniswap, the loan paid back, and all 30,500 XLM returned | `fb13d35721604904b6f75bb1a7a2f28ddbcc9c6dfd34d07c90dbbdcbc1facbaa` |
| Another loan opened with 20,328.49 XLM for 2,009 dollars, covered 110.04% at $0.10874904 | `de9c20289b20a664f08f45a1690b8ae215af507a610824affddee49b16589640` |
| The price fell to $0.10859469, so it was covered 109.88%, and it was closed. The safety pool paid the debt and got 20,226.85 XLM. Whoever closed it got 200 dollars and 101.64 XLM. This used 12.6% of the limit | `575cfd126e578dc3b01b94dd26aa4a13c57150ffee19d6f47c30fa35f41ee20f` |
| A Uniswap pool opened with 2,000 LUSD and 2,000 test USDC | `cf39e1bd9a6f20a00aa0292e8d5d63058b359e80a32269bd8c42227cd5cb3cf2` |

The one contract we added is `PriceRounds`, at `0x84a0cbabd62cf60af75a3391a12c19eef078cd02`. `tools/liquity/PriceRounds.hex` is what
Solidity 0.8.24 makes of `tools/liquity/PriceRounds.sol`:

```sh
solc --optimize --optimize-runs 200 --evm-version shanghai --metadata-hash none --no-cbor-metadata --bin PriceRounds.sol
```

Not tried: exchanging LUSD for XLM directly, which Liquity keeps closed for its first 14 days, and what happens when all loans
together are covered less than 150%.

## Other contracts brought from Ethereum

`npm run bring` and the page do this for any address. The bytes that created the contract on Ethereum create it on
Stellar, and the resulting code is compared.

| Contract | On Ethereum | On Stellar | Created on Stellar |
| --- | --- | --- | --- |
| Bored Ape Yacht Club | `0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d` | `0x87d8b50438bdf5e2d0338a38468f2bdb3c3167df` | `5a7c77a8df23570e5277428f2926fce291da6372f25af7df194d50f16f2fc482` |

## A payment for people to cheat with

The page has a real signed payment that anybody may change, repeat or point at another network. It was signed once,
and then its key was thrown away.

| What | Where |
| --- | --- |
| The wallet that signed it | `0x17B30baf2bD2E01d3dE0662E82BB298574A3DD01` |
| The payment of 10 XLM, the only one that counted | `410f5791c98ebab5c5bf97b0babf3c3ac228ab2dc66636411617ffaaae7e359c` |

The wallet holds 90 XLM. If any of the tricks worked, that would change.

## Trade check

In August 2026 Comet, an exchange on Stellar, [lost $717,519](https://smartcontractshacking.com/hacks/cometdex-hack-2026)
to a mistake that Balancer's original does not have. These are three pools of ours on the test network, each with
80% XLM and 20% USDC, and the guard that asks the original.

| Contract | On Stellar | What it runs |
| --- | --- | --- |
| Balancer's factory | `0x711d92e4c2a63547944f85072fd7e21584933a27`, in Trueport | The 24,407 bytes at `0x9424B1412450D0f8Fc2255FAf6046b98213B76Bd` on Ethereum, identical. It created the original pool |
| The helper that asks the original pool | `0x26349ff025ebb9fb2c44d8fec45cc1c709fd7f2e`, in Trueport | `guard/SecondOpinion.sol` |
| The guard | `CAHT5WOBFJTOHUQPXWOTWG233ZDBKFHWMMBJCCBB5LPL2G55GJT2VQHG` | `guard/src` |
| Comet in August | `CCPQC6UDZJISHN2MF2JR567YS6PKGOZBHLPTMXKSRICV2ZWRXTZ7O7BB` | The code from Stellar's main network, SHA-256 `8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36` |
| Comet in August, with the guard | `CCY5V3KVOLD7V5MD5KNPY736JQ2ZKOLCIOTIEXNY7TPSD3OYIHFK3K6H` | Built by `guard/comet/build.sh` |
| Comet as its authors fixed it | `CAHKBBGGZWG2APTUVXBPZFKUFEM5MRLE6GWO3S5P4WKQ5ER64CX7VYX6` | Built by `guard/comet/build.sh` |

| What happened | Stellar transaction |
| --- | --- |
| The trick, 60 XLM traded for XLM, went through on another pool with Comet's August code and left its books wrong | `b95aabf5883ca16c26f3820afdad9990790ac3194bc12be74813b0ccaf07cb82` |
| The same kind of trade on the pool with the guard, which cancelled it: "the original's books would say something else" | `d47d77b7cafbe9705fad995b4f94f25aa2c801f54c5765c9941f2a28f9aad85d` |
| A fair trade on the pool with the guard. It used 4.3% of what a transaction may do and cost 0.0046 XLM | `715d57ec23d8089e579e4771642e9d203008c84b12155cfea9145b7ff0bced2d` |
| The guard given to the pool, which can be done only once | `ce38fbf3a9453e51e37c02d6c6ddd96ac9336f8ab521f399c33f8d6e5a9c741f` |

250 random trades, the same ones on each pool. `npm run hunt plain 250 2026` makes them again, and `guarded` or
`fixed` instead of `plain` picks the other pools. The balances have to be the same for the trades to be the same.

| Pool | Same as the original | Books left wrong | Stopped by the guard | Refused by the pool |
| --- | --- | --- | --- | --- |
| Comet in August | 119 | 129 | | 2 |
| Comet in August, with the guard | 119 | 0 | 129 | 2 |
| Comet as its authors fixed it | 119 | 0 | 0 | 131 |

Where the two agree, no amount was more than 2 of the last digit apart. Stellar's tokens have 7 decimals and the
original counts in 18, so the last digits are rounded differently. The guard allows 2, and one more for every
100 tokens in the pool.

`guard/SecondOpinion.hex` is what Solidity 0.8.30 makes of `guard/SecondOpinion.sol`:

```sh
solc --optimize --optimize-runs 200 --evm-version cancun --metadata-hash none --no-cbor-metadata --bin SecondOpinion.sol
```

## Ethereum transactions replayed

Each one gave the same result, the same gas and the same events as Ethereum recorded.

| Ethereum transaction | Gas | Events | Replayed on Stellar |
| --- | --- | --- | --- |
| `0x75af8e8420bd4a2b1ed8a4c36d09c70a528823d9156e9e8eec042ce12296e545` | 66,536 | 2 | `f59f374eda390986d951236ca5cc1432797bbc8fa74c619738b4a5eb3daeb0d3` |
| `0x170e30115b6aac43c522aa1ab272090f24904f347f47d20fa94a0af666dbeba4` | 594,377 | 24 | `5a9eb41f3eed031c5eb7e5be44ffe73fccf335ec997264613a7c1e14c04042b1` |
| `0xcf909b84fdaccb5d2176569e5001b90a6bd42f0753cbb89c7051ef0fc130135b` | 63,209 | 1 | `322a3f6a062d6ee0752462b507a1475987edfaaeceafa7cd5c16cd6c087635c1` |
| `0xdbc730e441da63a0bc6fc9930d407e6f7b48bbe3f802a38545cb2286c01648d2` | 412,692 | 3 | `608ab5ebf71cf19b4e98f469a9f4852099ec761cc25f91305b644498c320a17d` |

Run `npm run replay` to do it with a fresh transaction from the last few minutes.

### 1,000 transactions at random

On 29 December 2026 we took 1,000 transactions at random from 84 Ethereum blocks, 26737259 to 26737443, in one
run, minutes after they happened. Every kind was allowed in, including the ones we knew would fail.
[replays.csv](replays.csv) has all of them, with the transaction on Stellar for each one that ran there.

| Result | Transactions |
| --- | --- |
| The same result, gas and events as Ethereum | 786 |
| Needs an earlier transaction from its block, so it cannot run alone | 171 |
| Different | 1 |
| A kind we refuse: blobs and temporary smart accounts | 28 |
| Too big for one Stellar transaction | 2 |
| Not run, because the free Ethereum node was too busy to answer | 12 |

Of the 786 that were the same, 532 called or created a contract and the other 254 were plain payments. The largest used
2,313,467 gas on Ethereum, and 97% of the computing one Stellar transaction may use.

These are the 555 contract transactions that ran, with the share of the computing one Stellar transaction may use:

| Gas used on Ethereum | Transactions | Share of the limit, typical | Share of the limit, highest |
| --- | --- | --- | --- |
| Under 60,000 | 272 | 1.4% | 2.2% |
| 60,000 to 150,000 | 192 | 2.0% | 12.9% |
| 150,000 to 300,000 | 65 | 7.3% | 20.4% |
| 300,000 to 600,000 | 20 | 13.3% | 58.1% |
| Over 600,000 | 6 | 56.7% | 97.1% |

**The different one** is `0x5efe9883a77d6a3923fc6d2c6c80a67c1d003c961695de6fa79881ecf27b9600`. Its contract compares the
hash of the block before with one it was given. Stellar does not show contracts old block hashes, so ours answers
zero, and the contract stopped with `WrongBlock()`. We ran it again in a test copy that was given that one hash, and it
came out the same as on Ethereum, with 317,992 gas and 14 events.

**The ones that cannot run alone** were checked too. 22 ran, and gave the same answer as Ethereum's own software from the
same starting state. The other 149 were refused before they started. In Ethereum's own blocks, each of those has an
earlier transaction in the same block that it was waiting for: one from the same sender, or a payment to it.

### The 50 contracts that did the most work

On 31 December 2026 we read 240 Ethereum blocks spread over one day, 26742399 to 26749569. We kept the contracts that at
least 20 different wallets had called, and took the 50 that used the most gas. Then we tried up to 10 transactions of each,
picked at random from the last 15 minutes, in five rounds of two. This is one run, with nothing left out.
[popular-contracts.csv](popular-contracts.csv) has the 50, and [popular.csv](popular.csv) has every transaction.

| Result | Transactions |
| --- | --- |
| The same result, gas and events as Ethereum | 354 |
| Needs an earlier transaction from its block, so it cannot run alone | 110 |
| Different | 1 |
| Too big for one Stellar transaction | 7 |
| A kind we refuse: blobs and temporary smart accounts | 7 |

Of the 110 that cannot run alone, 66 ran and gave the same answer as Ethereum's own software from the same starting state.
The other 44 were refused before they started, and Ethereum's software refuses them too.

How much of the limit they used depends mostly on their size. These are the 421 that ran and the 7 that were too big:

| Gas used on Ethereum | Ran | Share of the limit, typical | Share of the limit, highest | Too big |
| --- | --- | --- | --- | --- |
| Under 60,000 | 69 | 1.3% | 3.7% | 0 |
| 60,000 to 150,000 | 120 | 3.7% | 7.0% | 0 |
| 150,000 to 300,000 | 144 | 6.9% | 15.4% | 0 |
| 300,000 to 600,000 | 73 | 16.2% | 29.1% | 0 |
| Over 600,000 | 15 | 36.9% | 60.7% | 7 |

The 7 used between 787,050 and 5,206,352 gas and came from six contracts: Uniswap's Universal Router (two), OpenSea
Seaport, ParaSwap, Multicall3, DexRouter `0x8feab8…` and `0xbc1d97…`, which has no published name.

**The different one** is `0x7a24a26b97b6b4c8a9ebe310e6aaf5a2087b14718c51820a186894c4cf5f3905`. It has the same gas and the
same number of events, but the events say something else. It uses Zama's private tokens, and Zama's published code makes the
label of every private number from the hash of the block before. Stellar does not show contracts old block hashes, so the
labels are not the same. This is the limit that also stopped the different one above.

One of the 50, `0x9689992f…`, was not called in the minutes we tested, so it has no result.

### All 29 saved transactions

`contract/tests/mainnet` keeps 29 real transactions with everything they started from. On 29 December 2026
all of them were run on Stellar's test network, and every one matched Ethereum's result, gas and events.
`npm run replay all` does it again in about two minutes.

| Ethereum transaction | Gas | Run again on Stellar |
| --- | --- | --- |
| `0x02411e3163917daa4eceff9bed2570267e194b0840a612a881fedea006efcf16` | 39,496 | `cec9fb073e92d03c71da2f9aba76cb244c0070776858b7cdeac2f0c894e1a130` |
| `0x0af33ba91c2159c011abdead96826403aa5fd1db101014ec04f11ed4e616fe3c` | 40,360 | `d4077dea26c3c750c8a62f41f28a389ceeec84406c5925e8ebf075005489243f` |
| `0x0f1f04b8234df5ac665ce0431f93907c4603b4033b8710ef5ce010f7846eb662` | 33,049 | `9f2e28040c1fb2b119699225482a35fd2e728c5fdb0f8d60a67f1ad8530a3783` |
| `0x170e30115b6aac43c522aa1ab272090f24904f347f47d20fa94a0af666dbeba4` | 594,377 | `b332c08e15489d64e6f02a40f15d2aec642921507365bb11a7b93b6be94ba746` |
| `0x32a28c6e5b6848cbbf05fa61140e33883b742e0865f1519a85e8d3fb771f7b13` | 347,462 | `03f4aad07c393b0858a3f92f0be8acaf5096c393966c8e3032781386c04f96f5` |
| `0x3382c55e88f1e75608da328a1c713cd981bcfbe69a64c470274f0403dd3830b1` | 70,607 | `0ebd539507348f686dfcc4f1acd047c2d9b7a1fa5f7633f4a574fb08ee5e475f` |
| `0x3e74ed4cb462c1d4365cb26d2a692bb89ff6e6809131d0c4fcae5bdecfcaadad` | 262,455 | `37e52481124e9efce579096f81661b0aec9b11ccd8b24ba416a9db1174575a10` |
| `0x3f50ca2d074e44fbbe9b7098a49597b19877735b5198be1a2d7680ab2c51e9dc` | 24,190 | `8f556fcd7ac0e63126b9ff198d6fe4313beedfc2ef26072c787b8d5078849e73` |
| `0x4840b9083454d97fd2e823326303822d0412068c6d30d1b3fba18b74025f3104` | 29,249 | `f08b6ec32e8a1588b83e6c31472beb29047e960d0c67be34881381d360d714a2` |
| `0x53b3e71ecbdbf460a6784fc2530f8bd7371190ab1de11d4b56857c2d55aafa33` | 48,613 | `279959fdc0a41bf655f02e964b6f8b2121cff4b28e083cbc7b48ca5eb1b5711e` |
| `0x59f05e110f63a9b59173df1972ae0329940808a5edfb55e04636263bfaf698a8` | 145,780 | `1d68c89245687604e383f82b65574ad241da5ecacf4e3e49a8df2dd2b59b22be` |
| `0x5aebc8dfa624878a0ffaeb41f939735f240032f2ac53263d14d8c64b4b563244` | 478,448 | `54545097a8c3a8d7fc3edb207169bf97765b973092d284831c6e36a81141eb1c` |
| `0x5db438d24326c87881867e464b74a90474d0c407bff280b56b7c185a769e76b0` | 102,131 | `4d1054254047530ffc7ac8c4d2248ff9b58c1a1f30c90da84b6d9c3c508949cc` |
| `0x6e4f8b0f145c573f4f4705e7994b151374f43d518b74fa24d07ff3949c01c85b` | 22,160 | `4eeb191b62782a9b4e4e591a89ef96c507607ac9fae0886f6403532b99caa90c` |
| `0x75af8e8420bd4a2b1ed8a4c36d09c70a528823d9156e9e8eec042ce12296e545` | 66,536 | `41162607f0663f7ac94e3eae75942d92ba3f828bded4df951c27fbeeb75427b0` |
| `0x78cd944c4ab6258c8cf25a3b11af7c138f631c54e9d2aa968d5bc4f203c8b37e` | 257,965 | `d5185ad177be2805f6503fb2be156a4c1f044f985701386393760a8c1ad9bedc` |
| `0x7ef6e912bed1866f96ff88d776a4ae1bb8e84406f43dc25f7d2735b087652ab8` | 195,214 | `088a0ad1f4dfcdbf3175e9356b2b86d92e5c1b6d6a3e4e85d6e7ff28dd1b4023` |
| `0x7f72ebf53385f995db512934fd87004ddb5da64b69582665b46c4d0a77f69514` | 45,993 | `f1d679b0d51301bc644f94a740f7ebc4796a1928cc1a686f77e09b64aa608188` |
| `0x83ce05aa3fedc2a60ebbc4819336483cffe1c028474ccfc3dd4b9e4c8e1a15c0` | 106,518 | `8719e5a1c2deb69f9694b5bbaaa608ec19907d5e74b108ad6d93490825225601` |
| `0x85589504166a4d8a48e1ea7320dfed647b18f430109c7abd8a6bc677db7635b4` | 64,173 | `e74f31c35bc02eddf4e8550fa078438fe36b0cd5952094d9c1f00ff924e49ac3` |
| `0x8cf182cc8a4e2b53d547aa2b00d1cf27d3f2f9dc78ba305258ad3c50c1d5c4ad` | 354,263 | `684a962da4b60eb749e783a4bb1bd54e423a8f7d67e1b4a9d8ba02e34c911ec5` |
| `0x9795d7117197f685468a570d3b8fc594fa2acabed8bfe9874574b9c4e08a8b6f` | 141,232 | `9e387e7ae33573b15ef0f1b0e0cd285c6ea920aebd3fa06f93e6b7699f0347e0` |
| `0x991c45f3bd731e5ee3c5f4040e716000e5ff8760e014d5c2183d300b09e0f264` | 63,209 | `263e5520ac78225f7c5269f6e54ef7390ea18c7977a3d04fa2bc09e110f94770` |
| `0x9fb27d6fd8668eddd66b2c177df6f0a047ae3858315ee9809fd7ed4fe59ceb68` | 57,600 | `6c79f715cb6a01e04067ddefe89774466980c3d10d2ef4eec09df2c85e719faf` |
| `0xbe2a23af42dbde964e7e09c2f882f83a5fb34c88baead1d5b2f3cfb14c0bab1b` | 80,745 | `512c89158fee696862863149e014fd949d453c3d548af905d3cf1ce0665172a5` |
| `0xc4e95e77e6ceca167de111158d12ec0af22066ca1ac7b4132b71cdcfa624a223` | 173,677 | `91f47de944352fce0b5df6391ad5252c3030a3591392a5df1925202d488e4abb` |
| `0xcf909b84fdaccb5d2176569e5001b90a6bd42f0753cbb89c7051ef0fc130135b` | 63,209 | `9a763ae42007c4a5c4622d9abca3a14d65ca5741dcdc0616e65093d3ecab885e` |
| `0xdbc730e441da63a0bc6fc9930d407e6f7b48bbe3f802a38545cb2286c01648d2` | 412,692 | `f1c633be31ef53827fcf0cd99ca0558241129409f272eb79d6db9c8bfc17d44f` |
| `0xf1b8e0cbc1d54ecff819765523e8d650b2faa5f4cc7d607559fe254b3323a6b9` | 53,844 | `0f8e10b38af59d6c787f7b8160b2034295c89b2dd24bec9f6e48f908ffcd4733` |

### Transactions that need an earlier one

Some transactions depend on an earlier one in the same block. The free Ethereum node only gives the state
at the start of a block, so for those the command compares with Ethereum's own software, run from that
same starting state, and says so.
