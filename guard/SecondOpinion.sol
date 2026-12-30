// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface Factory {
    function newBPool() external returns (Pool);
}

/// The parts of Balancer's original pool that are used here.
interface Pool {
    function bind(address token, uint256 balance, uint256 weight) external;
    function rebind(address token, uint256 balance, uint256 weight) external;
    function setSwapFee(uint256 fee) external;
    function setPublicSwap(bool open) external;
    function getBalance(address token) external view returns (uint256);
    function swapExactAmountIn(address sold, uint256 amount, address bought, uint256 least, uint256 price) external returns (uint256, uint256);
    function swapExactAmountOut(address sold, uint256 most, address bought, uint256 amount, uint256 price) external returns (uint256, uint256);
}

/// A token that says yes to everything. The question is what the pool writes in its books, so no real money is needed.
contract Blank {
    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }

    function transferFrom(address, address, uint256) external pure returns (bool) {
        return true;
    }
}

/// Owns one of Balancer's original pools. For each question it sets that pool up like the one being checked, makes the
/// same trade there, and says what came out.
contract SecondOpinion {
    struct Side {
        uint256 balance;
        uint256 weight;
    }

    Pool public immutable pool;
    address immutable first = address(new Blank());
    address immutable second = address(new Blank());

    constructor(Factory factory) {
        pool = factory.newBPool();
        pool.bind(first, 1 ether, 1 ether);
        pool.bind(second, 1 ether, 1 ether);
        pool.setPublicSwap(true);
    }

    /// `amount` is what goes in, or what comes out if `exactOut`. A trade of a token for itself is `same`.
    /// Answers with the other amount, then what the pool's books say about each token afterwards.
    function trade(Side calldata sold, Side calldata bought, bool same, bool exactOut, uint256 amount, uint256 fee)
        external
        returns (uint256 other, uint256 soldAfter, uint256 boughtAfter)
    {
        // Nobody can sign as address zero, so this only ever runs as a preview and always starts from the same pool.
        require(msg.sender == address(0), "preview only");
        pool.setSwapFee(fee);
        pool.rebind(first, sold.balance, sold.weight);
        if (!same) pool.rebind(second, bought.balance, bought.weight);
        address out = same ? first : second;
        (other,) = exactOut
            ? pool.swapExactAmountOut(first, type(uint256).max, out, amount, type(uint256).max)
            : pool.swapExactAmountIn(first, amount, out, 0, type(uint256).max);
        (soldAfter, boughtAfter) = (pool.getBalance(first), pool.getBalance(out));
    }
}
