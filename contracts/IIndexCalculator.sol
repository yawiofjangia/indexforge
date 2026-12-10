// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IIndexCalculator
 * @notice Read-only composability interface for IndexForge index level, weight, and drift queries.
 * @dev Informational infrastructure only — exposes view functions and the LevelComputed event
 *      for downstream contracts, analytics tools, and dashboards. Moves no value, holds no
 *      assets, and performs no trading.
 */
interface IIndexCalculator {
    /**
     * @notice Emitted when an index level is initialized, poked, or rebalanced.
     * @param indexId 1-based index identifier from IndexRegistry.
     * @param level Computed 18-decimal index level.
     * @param timestamp Block timestamp when the level was recorded.
     */
    event LevelComputed(uint256 indexed indexId, uint256 level, uint256 timestamp);

    /**
     * @notice Computes the live 18-decimal index level from current feed prices.
     * @param indexId 1-based index identifier.
     * @return level Current index level (18-decimal fixed point).
     */
    function computeLevel(uint256 indexId) external view returns (uint256 level);

    /**
     * @notice Returns current constituent weights in basis points using floor division.
     * @param indexId 1-based index identifier.
     * @return weightsBps Array of current constituent weights in basis points.
     */
    function currentWeights(uint256 indexId) external view returns (uint16[] memory weightsBps);

    /**
     * @notice Returns the maximum absolute weight deviation |current - target| in basis points.
     * @param indexId 1-based index identifier.
     * @return maxDriftBps Largest constituent weight deviation in basis points.
     */
    function driftBps(uint256 indexId) external view returns (uint16 maxDriftBps);

    /**
     * @notice Returns the stored calculation state for an index.
     * @param indexId 1-based index identifier.
     */
    function getIndexState(uint256 indexId)
        external
        view
        returns (
            uint256[] memory shares,
            uint256 divisor,
            uint256 lastLevel,
            uint64 lastComputedAt,
            uint64 initTimestamp,
            bool initialized
        );

    /**
     * @notice Returns whether an index has been initialized.
     * @param indexId 1-based index identifier.
     */
    function isInitialized(uint256 indexId) external view returns (bool);

    /**
     * @notice Returns the Unix timestamp when an index was initialized (0 if uninitialized).
     * @param indexId 1-based index identifier.
     */
    function initializedAt(uint256 indexId) external view returns (uint256);
}
