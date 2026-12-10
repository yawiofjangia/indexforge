// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IndexRegistry
 * @notice Permissionless on-chain registry for rules-based stock index configurations.
 * @dev Informational primitive only: stores index definitions (constituent labels,
 *      target weights, rebalance cadence, drift threshold, base level). Moves no value,
 *      issues no tokens, and performs no trading. No admin pause or upgradeability.
 */
contract IndexRegistry {
    uint256 public constant MIN_CONSTITUENTS = 2;
    uint256 public constant MAX_CONSTITUENTS = 20;
    uint256 public constant BPS_DENOM = 10_000;
    uint32 public constant MIN_REBALANCE_INTERVAL = 60;
    uint16 public constant MAX_DRIFT_THRESHOLD_BPS = 5_000;

    struct IndexConfig {
        string name;
        bytes32[] symbols;
        uint16[] weightsBps;
        uint32 rebalanceInterval;
        uint16 driftThresholdBps;
        uint256 baseLevel;
        address creator;
        uint64 createdAt;
    }

    uint256 public indexCount;
    mapping(uint256 => IndexConfig) private _indexes;

    event IndexCreated(
        uint256 indexed indexId,
        address indexed creator,
        string name,
        uint256 constituentCount,
        uint32 rebalanceInterval,
        uint16 driftThresholdBps,
        uint256 baseLevel
    );

    error EmptyName();
    error InvalidConstituentCount(uint256 count);
    error LengthMismatch();
    error EmptySymbol(uint256 index);
    error DuplicateSymbol(bytes32 symbol);
    error ZeroWeight(uint256 index);
    error InvalidWeightSum(uint256 sum);
    error IntervalTooShort(uint32 interval);
    error DriftThresholdTooHigh(uint16 driftThresholdBps);
    error ZeroBaseLevel();
    error IndexNotFound(uint256 indexId);

    /**
     * @notice Permissionlessly registers a new rules-based index configuration.
     * @dev Informational only: records a basket specification on-chain; moves no funds
     *      and creates no token. Ticker symbols are opaque labels only.
     * @param name Human-readable index name (e.g., "FORGE-5").
     * @param symbols 2 to 20 unique, non-empty bytes32 constituent labels.
     * @param weightsBps Target weights in basis points (each > 0, sum == 10000).
     * @param rebalanceInterval Minimum seconds between scheduled rebalances (>= 60).
     * @param driftThresholdBps Max constituent drift in bps that triggers early rebalance (<= 5000; 0 disables drift trigger).
     * @param baseLevel Initial index level in 18-decimal fixed point (e.g., 1000e18). Must be > 0.
     * @return indexId Newly assigned 1-based index identifier.
     */
    function createIndex(
        string calldata name,
        bytes32[] calldata symbols,
        uint16[] calldata weightsBps,
        uint32 rebalanceInterval,
        uint16 driftThresholdBps,
        uint256 baseLevel
    ) external returns (uint256 indexId) {
        if (bytes(name).length == 0) revert EmptyName();

        uint256 n = symbols.length;
        if (n < MIN_CONSTITUENTS || n > MAX_CONSTITUENTS) {
            revert InvalidConstituentCount(n);
        }
        if (n != weightsBps.length) revert LengthMismatch();
        if (rebalanceInterval < MIN_REBALANCE_INTERVAL) {
            revert IntervalTooShort(rebalanceInterval);
        }
        if (driftThresholdBps > MAX_DRIFT_THRESHOLD_BPS) {
            revert DriftThresholdTooHigh(driftThresholdBps);
        }
        if (baseLevel == 0) revert ZeroBaseLevel();

        uint256 weightSum = 0;
        for (uint256 i = 0; i < n; ++i) {
            bytes32 sym = symbols[i];
            if (sym == bytes32(0)) revert EmptySymbol(i);

            for (uint256 j = 0; j < i; ++j) {
                if (symbols[j] == sym) revert DuplicateSymbol(sym);
            }

            uint16 w = weightsBps[i];
            if (w == 0) revert ZeroWeight(i);
            weightSum += w;
        }
        if (weightSum != BPS_DENOM) revert InvalidWeightSum(weightSum);

        indexId = ++indexCount;
        IndexConfig storage cfg = _indexes[indexId];
        cfg.name = name;
        cfg.rebalanceInterval = rebalanceInterval;
        cfg.driftThresholdBps = driftThresholdBps;
        cfg.baseLevel = baseLevel;
        cfg.creator = msg.sender;
        cfg.createdAt = uint64(block.timestamp);

        for (uint256 i = 0; i < n; ++i) {
            cfg.symbols.push(symbols[i]);
            cfg.weightsBps.push(weightsBps[i]);
        }

        emit IndexCreated(
            indexId,
            msg.sender,
            name,
            n,
            rebalanceInterval,
            driftThresholdBps,
            baseLevel
        );
    }

    /**
     * @notice Returns the full configuration for a registered index.
     * @dev Reverts with IndexNotFound if indexId is not registered. Informational only.
     * @param indexId 1-based index identifier.
     * @return config Stored IndexConfig struct.
     */
    function getIndex(uint256 indexId) external view returns (IndexConfig memory config) {
        if (!exists(indexId)) revert IndexNotFound(indexId);
        return _indexes[indexId];
    }

    /**
     * @notice Checks whether an indexId has been registered.
     * @param indexId 1-based index identifier.
     * @return True if indexId is in [1, indexCount].
     */
    function exists(uint256 indexId) public view returns (bool) {
        return indexId > 0 && indexId <= indexCount;
    }
}
