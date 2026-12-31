// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface Feed {
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// Liquity compares each price with the one before it. A Stellar price feed only gives Trueport the latest one, so
/// this remembers the last two it was shown. It never makes up or changes a price.
contract PriceRounds {
    struct Price {
        uint80 round;
        int256 answer;
    }

    Feed public immutable feed;
    Price public last;
    Price public before;

    constructor(Feed _feed) {
        feed = _feed;
        remember();
    }

    /// Anyone may call this. It does nothing until Stellar has a newer price.
    function remember() public {
        (uint80 round, int256 answer, , , ) = feed.latestRoundData();
        if (round <= last.round) return;
        before = last;
        last = Price(round, answer);
    }

    function decimals() external view returns (uint8) {
        return feed.decimals();
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return feed.latestRoundData();
    }

    /// The newest price remembered at or before a round.
    function getRoundData(uint80 round) external view returns (uint80, int256, uint256, uint256, uint80) {
        Price memory p = last.round <= round ? last : before;
        require(p.round > 0 && p.round <= round, "No data present");
        return (p.round, p.answer, p.round, p.round, p.round);
    }
}
