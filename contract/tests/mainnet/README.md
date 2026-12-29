Real Ethereum transactions. Each file holds the signed transaction, the state it started from, and the
result Ethereum recorded, so it can be replayed for as long as you like. `npm run replay` and the web page
use these files too.

25 are from Ethereum block 26732341, saved with `node tools/collect.mjs`.

We took 59 at random. 50 gave exactly the result Ethereum recorded, and these 25 are a spread of those,
from the cheapest to one that used 478,448 gas. The other nine are not here:

* Five depend on an earlier transaction in the same block. Ethereum's own software refuses them too when
  it starts from the end of the block before.
* Four were missing part of their starting state when they were saved.

The other four had already been replayed on Stellar. A replay on Stellar carries everything it started from,
so `node tools/keep.mjs` read them back from there.
