// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IPriceFeed
 * @notice Minimal read-only price feed interface for IndexForge.
 * @dev Informational infrastructure only: this interface exposes reference prices for
 *      index level calculation and moves no value. Ticker symbols (e.g., AAPL, MSFT)
 *      are opaque bytes32 labels only and confer no rights in any underlying issuer.
 *
 *      Mainnet Chainlink Adapter Path:
 *      On Base mainnet, a thin adapter contract implements IPriceFeed by mapping each
 *      bytes32 symbol to a Chainlink AggregatorV3Interface address. In `getPrice(symbol)`,
 *      the adapter queries `aggregator.latestRoundData()`, verifies `answer > 0` and
 *      `block.timestamp - updatedAt <= maxStaleness`, normalizes `decimals()` to 8
 *      decimals if needed, and returns `(uint256(answer), updatedAt)`. `latestRoundData`
 *      forwards the AggregatorV3 tuple directly so downstream consumers can inspect
 *      round metadata without changing the IndexCalculator or RebalanceKeeper contracts.
 */
interface IPriceFeed {
    /**
     * @notice Returns the latest reference price (8 decimals) and last-updated timestamp.
     * @param symbol Right-padded or left-padded bytes32 identifier for a constituent label.
     * @return price8 Price scaled by 1e8 (e.g., $232.50 -> 23250000000). Zero if unset.
     * @return updatedAt Unix timestamp (seconds) when the price was last recorded.
     */
    function getPrice(bytes32 symbol) external view returns (uint256 price8, uint256 updatedAt);

    /**
     * @notice Chainlink AggregatorV3-shaped view for mainnet adapter compatibility.
     * @param symbol bytes32 identifier for a constituent label.
     * @return roundId Monotonically increasing round counter for the symbol.
     * @return answer Signed 8-decimal price value.
     * @return startedAt Timestamp when the round started.
     * @return updatedAt Timestamp when the round was last updated.
     * @return answeredInRound Round ID in which the answer was computed.
     */
    function latestRoundData(bytes32 symbol)
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}
