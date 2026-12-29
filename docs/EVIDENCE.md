# Evidence

Everything here is on Stellar's public test network and can be checked without trusting us. Add a
transaction hash to `https://stellar.expert/explorer/testnet/tx/` to see it.

## The contract

`CB5ARLJBORDXQJV3HFMDXQTJAW7GRW3VZEV6R2BMT4RDLGRWDKEGNZXA`

| What | Stellar transaction |
| --- | --- |
| Code uploaded | `ba11ab1a17f5149826d5332f81d6c099ff14103ff2a6bbb951f132788bc272b3` |
| Contract created | `f92713252377d6618f1aeb05c73eb65255266cb2a107e4b6cc45e365320ecfcc` |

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
| 10 XLM traded for 1.021258 USDC, approved by a person in MetaMask | `d8690286e3e40991b315e423f45c9683a58d0970f394b03aa5e21a5dc7e61c68` |

## Ethereum transactions replayed

Each one gave the same result, the same gas and the same events as Ethereum recorded.

| Ethereum transaction | Gas | Events | Replayed on Stellar |
| --- | --- | --- | --- |
| `0x75af8e8420bd4a2b1ed8a4c36d09c70a528823d9156e9e8eec042ce12296e545` | 66,536 | 2 | `f59f374eda390986d951236ca5cc1432797bbc8fa74c619738b4a5eb3daeb0d3` |
| `0x170e30115b6aac43c522aa1ab272090f24904f347f47d20fa94a0af666dbeba4` | 594,377 | 24 | `5a9eb41f3eed031c5eb7e5be44ffe73fccf335ec997264613a7c1e14c04042b1` |
| `0xcf909b84fdaccb5d2176569e5001b90a6bd42f0753cbb89c7051ef0fc130135b` | 63,209 | 1 | `322a3f6a062d6ee0752462b507a1475987edfaaeceafa7cd5c16cd6c087635c1` |
| `0xdbc730e441da63a0bc6fc9930d407e6f7b48bbe3f802a38545cb2286c01648d2` | 412,692 | 3 | `608ab5ebf71cf19b4e98f469a9f4852099ec761cc25f91305b644498c320a17d` |

Run `npm run replay` to do it with a fresh transaction from the last few minutes.

Some transactions depend on an earlier one in the same block. The free Ethereum node only gives the state
at the start of a block, so for those the command compares with Ethereum's own software, run from that
same starting state, and says so.
