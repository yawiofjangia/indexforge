// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceFeed} from "./IPriceFeed.sol";
import {IIndexCalculator} from "./IIndexCalculator.sol";
import {IndexRegistry} from "./IndexRegistry.sol";

/**
 * @title IndexCalculator
 * @notice Divisor-method index level, constituent weight, and drift calculator.
 * @dev Informational infrastructure only — computes index levels from an IPriceFeed,
 *      holds no assets, moves no value, and issues no tokens.
 *
 *      Scaling & Divisor Math:
 *      - Prices `p_i` from IPriceFeed use 8 decimals (`PRICE_SCALE = 1e8`).
 *      - Index shares `s_i`, `divisor`, `baseLevel`, and output `level` use 18 decimals (`WAD = 1e18`).
 *      - Target weights `w_i` use basis points (`BPS_DENOM = 10_000`, sum == 10_000).
 *
 *      Initialization (`initialize`):
 *      - `divisor = WAD` (1.0 in 18-dec fixed point).
 *      - For each constituent i:
 *          `s_i = (baseLevel * w_i * PRICE_SCALE) / (BPS_DENOM * p_i)`
 *        So `s_i * p_i / PRICE_SCALE ~= baseLevel * w_i / BPS_DENOM`.
 *      - Raw weighted sum:
 *          `rawSum = sum_i (s_i * p_i)`   [units: WAD * PRICE_SCALE = 1e26]
 *      - Index level:
 *          `level = (rawSum * WAD) / (divisor * PRICE_SCALE)`   [units: WAD = 1e18]
 *        At initialization (`divisor == WAD`), `level == rawSum / PRICE_SCALE ~= baseLevel`
 *        (within a few hundred wei of integer division rounding, i.e. < 1e-15 relative error).
 *
 *      Divisor-Adjusted Rebalance (`rebalance`, called by RebalanceKeeper):
 *      - Compute `levelBefore = computeLevel(indexId)` at current prices `p_i`.
 *      - Recompute target shares anchored to `baseLevel`:
 *          `s'_i = (baseLevel * w_i * PRICE_SCALE) / (BPS_DENOM * p_i)`
 *          `newRawSum = sum_i (s'_i * p_i)`
 *      - Solve for `divisorAfter` so `levelAfter == levelBefore`:
 *          `divisorAfter = (newRawSum * WAD) / (levelBefore * PRICE_SCALE)`
 *        Then:
 *          `levelAfter = (newRawSum * WAD) / (divisorAfter * PRICE_SCALE) ~= levelBefore`
 *        This mirrors standard S&P/DJIA divisor adjustment: weights snap back to target
 *        while the index level remains continuous across the rebalance event.
 */
contract IndexCalculator is IIndexCalculator {
    uint256 public constant WAD = 1e18;
    uint256 public constant PRICE_SCALE = 1e8;
    uint256 public constant BPS_DENOM = 10_000;

    struct IndexState {
        uint256[] shares;
        uint256 divisor;
        uint256 lastLevel;
        uint64 lastComputedAt;
        uint64 initializedAt;
        bool initialized;
    }

    IndexRegistry public immutable registry;
    IPriceFeed public immutable priceFeed;
    address public immutable owner;
    address public keeper;

    mapping(uint256 => IndexState) private _states;

    event KeeperSet(address indexed keeper);
    event IndexInitialized(
        uint256 indexed indexId,
        uint256 initialLevel,
        uint256 divisor,
        uint256 timestamp
    );

    error NotOwner();
    error NotKeeper();
    error KeeperAlreadySet();
    error ZeroAddress();
    error AlreadyInitialized(uint256 indexId);
    error NotInitialized(uint256 indexId);
    error MissingPrice(bytes32 symbol);
    error ZeroLevel();
    error ZeroDivisor();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyKeeper() {
        if (msg.sender != keeper) revert NotKeeper();
        _;
    }

    /**
     * @notice Constructs the calculator bound to an IndexRegistry and IPriceFeed.
     * @param registry_ Deployed IndexRegistry address.
     * @param priceFeed_ Deployed IPriceFeed address.
     */
    constructor(address registry_, address priceFeed_) {
        if (registry_ == address(0) || priceFeed_ == address(0)) revert ZeroAddress();
        registry = IndexRegistry(registry_);
        priceFeed = IPriceFeed(priceFeed_);
        owner = msg.sender;
    }

    /**
     * @notice Permanently authorizes the RebalanceKeeper contract to apply divisor-adjusted rebalances.
     * @dev Owner-only one-time wiring executed at deployment. Reverts with KeeperAlreadySet once
     *      configured so the keeper can never be swapped — the rebalance rule enforcer is immutable.
     *      Moves no value.
     * @param newKeeper Address of the RebalanceKeeper contract.
     */
    function setKeeper(address newKeeper) external onlyOwner {
        if (keeper != address(0)) revert KeeperAlreadySet();
        if (newKeeper == address(0)) revert ZeroAddress();
        keeper = newKeeper;
        emit KeeperSet(newKeeper);
    }

    /**
     * @notice Initializes index shares and divisor at current feed prices.
     * @dev Permissionless once per registered indexId. Reverts if any constituent price
     *      is missing/zero or if already initialized. Informational only.
     * @param indexId 1-based index identifier from IndexRegistry.
     * @return initialLevel Computed index level at initialization (~= baseLevel).
     */
    function initialize(uint256 indexId) external returns (uint256 initialLevel) {
        IndexState storage st = _states[indexId];
        if (st.initialized) revert AlreadyInitialized(indexId);

        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint256 n = cfg.symbols.length;

        uint256 rawSum = 0;
        for (uint256 i = 0; i < n; ++i) {
            uint256 price8 = _requirePrice(cfg.symbols[i]);
            uint256 share = (cfg.baseLevel * uint256(cfg.weightsBps[i]) * PRICE_SCALE) /
                (BPS_DENOM * price8);
            st.shares.push(share);
            rawSum += share * price8;
        }

        st.divisor = WAD;
        st.initialized = true;
        st.initializedAt = uint64(block.timestamp);

        initialLevel = (rawSum * WAD) / (WAD * PRICE_SCALE);
        if (initialLevel == 0) revert ZeroLevel();

        st.lastLevel = initialLevel;
        st.lastComputedAt = uint64(block.timestamp);

        emit IndexInitialized(indexId, initialLevel, WAD, block.timestamp);
        emit LevelComputed(indexId, initialLevel, block.timestamp);
    }

    /**
     * @notice Computes the live 18-decimal index level from current feed prices.
     * @dev Read-only view. Reverts if uninitialized or if any constituent price is zero.
     * @param indexId 1-based index identifier.
     * @return level Current index level (18-decimal fixed point).
     */
    function computeLevel(uint256 indexId) public view override returns (uint256 level) {
        IndexState storage st = _states[indexId];
        if (!st.initialized) revert NotInitialized(indexId);

        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint256 rawSum = _rawBasketSum(cfg.symbols, st.shares);
        level = (rawSum * WAD) / (st.divisor * PRICE_SCALE);
    }

    /**
     * @notice Returns current constituent weights in basis points using floor division.
     * @dev Because integer floor division is used per constituent, the returned weights
     *      sum to between (10000 - n) and 10000 for n constituents. Read-only view.
     * @param indexId 1-based index identifier.
     * @return weightsBps Array of current weights in basis points.
     */
    function currentWeights(uint256 indexId) public view override returns (uint16[] memory weightsBps) {
        IndexState storage st = _states[indexId];
        if (!st.initialized) revert NotInitialized(indexId);

        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint256 n = cfg.symbols.length;
        uint256[] memory values = new uint256[](n);
        uint256 rawSum = 0;

        for (uint256 i = 0; i < n; ++i) {
            uint256 price8 = _requirePrice(cfg.symbols[i]);
            uint256 v = st.shares[i] * price8;
            values[i] = v;
            rawSum += v;
        }
        if (rawSum == 0) revert ZeroLevel();

        weightsBps = new uint16[](n);
        for (uint256 i = 0; i < n; ++i) {
            weightsBps[i] = uint16((values[i] * BPS_DENOM) / rawSum);
        }
    }

    /**
     * @notice Returns the maximum absolute weight deviation |current - target| in bps.
     * @dev Read-only view used by RebalanceKeeper and dashboards to monitor drift.
     * @param indexId 1-based index identifier.
     * @return maxDriftBps Largest constituent weight deviation in basis points.
     */
    function driftBps(uint256 indexId) external view override returns (uint16 maxDriftBps) {
        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint16[] memory cur = currentWeights(indexId);
        uint256 n = cur.length;

        for (uint256 i = 0; i < n; ++i) {
            uint16 target = cfg.weightsBps[i];
            uint16 diff = cur[i] >= target ? cur[i] - target : target - cur[i];
            if (diff > maxDriftBps) {
                maxDriftBps = diff;
            }
        }
    }

    /**
     * @notice Permissionlessly records the current index level on-chain via LevelComputed event.
     * @dev Provides an auditable on-chain history anchor for dashboards. Moves no value.
     * @param indexId 1-based index identifier.
     * @return level Recorded 18-decimal index level.
     */
    function poke(uint256 indexId) external returns (uint256 level) {
        IndexState storage st = _states[indexId];
        if (!st.initialized) revert NotInitialized(indexId);

        level = computeLevel(indexId);
        st.lastLevel = level;
        st.lastComputedAt = uint64(block.timestamp);

        emit LevelComputed(indexId, level, block.timestamp);
    }

    /**
     * @notice Applies a divisor-adjusted rebalance back to target weights at current prices.
     * @dev Restricted to the authorized RebalanceKeeper contract so schedule/drift rules
     *      are enforced on-chain. Adjusts shares and divisor so levelAfter ~= levelBefore.
     *      Informational only — moves no assets.
     * @param indexId 1-based index identifier.
     * @return levelBefore Index level immediately prior to rebalance.
     * @return levelAfter Index level immediately after rebalance.
     * @return divisorBefore Divisor prior to rebalance (18-dec).
     * @return divisorAfter Divisor after rebalance (18-dec).
     */
    function rebalance(uint256 indexId)
        external
        onlyKeeper
        returns (
            uint256 levelBefore,
            uint256 levelAfter,
            uint256 divisorBefore,
            uint256 divisorAfter
        )
    {
        IndexState storage st = _states[indexId];
        if (!st.initialized) revert NotInitialized(indexId);

        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint256 n = cfg.symbols.length;

        uint256[] memory prices8 = new uint256[](n);
        uint256 oldRawSum = 0;
        for (uint256 i = 0; i < n; ++i) {
            uint256 p = _requirePrice(cfg.symbols[i]);
            prices8[i] = p;
            oldRawSum += st.shares[i] * p;
        }

        divisorBefore = st.divisor;
        levelBefore = (oldRawSum * WAD) / (divisorBefore * PRICE_SCALE);
        if (levelBefore == 0) revert ZeroLevel();

        uint256 newRawSum = 0;
        for (uint256 i = 0; i < n; ++i) {
            uint256 newShare = (cfg.baseLevel * uint256(cfg.weightsBps[i]) * PRICE_SCALE) /
                (BPS_DENOM * prices8[i]);
            st.shares[i] = newShare;
            newRawSum += newShare * prices8[i];
        }

        divisorAfter = (newRawSum * WAD) / (levelBefore * PRICE_SCALE);
        if (divisorAfter == 0) revert ZeroDivisor();

        st.divisor = divisorAfter;
        levelAfter = (newRawSum * WAD) / (divisorAfter * PRICE_SCALE);
        st.lastLevel = levelAfter;
        st.lastComputedAt = uint64(block.timestamp);

        emit LevelComputed(indexId, levelAfter, block.timestamp);
    }

    /**
     * @notice Returns the stored calculation state for an index.
     * @param indexId 1-based index identifier.
     */
    function getIndexState(uint256 indexId)
        external
        view
        override
        returns (
            uint256[] memory shares,
            uint256 divisor,
            uint256 lastLevel,
            uint64 lastComputedAt,
            uint64 initTimestamp,
            bool initialized
        )
    {
        IndexState storage st = _states[indexId];
        return (
            st.shares,
            st.divisor,
            st.lastLevel,
            st.lastComputedAt,
            st.initializedAt,
            st.initialized
        );
    }

    /**
     * @notice Returns whether an index has been initialized.
     * @param indexId 1-based index identifier.
     */
    function isInitialized(uint256 indexId) external view override returns (bool) {
        return _states[indexId].initialized;
    }

    /**
     * @notice Returns the Unix timestamp when an index was initialized (0 if uninitialized).
     * @param indexId 1-based index identifier.
     */
    function initializedAt(uint256 indexId) external view override returns (uint256) {
        return uint256(_states[indexId].initializedAt);
    }

    function _requirePrice(bytes32 symbol) internal view returns (uint256 price8) {
        uint256 updatedAt;
        (price8, updatedAt) = priceFeed.getPrice(symbol);
        if (price8 == 0 || updatedAt == 0) revert MissingPrice(symbol);
    }

    function _rawBasketSum(bytes32[] memory symbols, uint256[] storage shares)
        internal
        view
        returns (uint256 rawSum)
    {
        uint256 n = symbols.length;
        for (uint256 i = 0; i < n; ++i) {
            uint256 price8 = _requirePrice(symbols[i]);
            rawSum += shares[i] * price8;
        }
    }
}
