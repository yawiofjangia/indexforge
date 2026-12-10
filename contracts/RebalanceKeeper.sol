// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IndexRegistry} from "./IndexRegistry.sol";
import {IndexCalculator} from "./IndexCalculator.sol";

/**
 * @title RebalanceKeeper
 * @notice Chainlink-Automation-compatible keeper for verifiable on-chain index rebalances.
 * @dev Informational infrastructure only: triggers divisor-adjusted weight resets inside
 *      IndexCalculator when either the configured schedule interval has elapsed or
 *      constituent drift reaches driftThresholdBps. Moves no value and executes no trades.
 *
 *      Mainnet Automation Path:
 *      This contract exposes the standard Chainlink Automation `checkUpkeep` /
 *      `performUpkeep` signatures. On Base mainnet, register a Custom Logic Upkeep
 *      pointing at this contract with `checkData = abi.encode(indexId)` — no contract
 *      changes are required. On testnet, anyone may call `performUpkeep` once the
 *      on-chain condition holds (permissionless keeper = verifiable schedule).
 */
contract RebalanceKeeper {
    enum Trigger {
        SCHEDULE,
        DRIFT
    }

    IndexRegistry public immutable registry;
    IndexCalculator public immutable calculator;

    mapping(uint256 => uint64) public lastRebalanceAt;
    mapping(uint256 => uint256) public rebalanceCount;

    event Rebalanced(
        uint256 indexed indexId,
        uint256 levelBefore,
        uint256 levelAfter,
        uint256 divisorBefore,
        uint256 divisorAfter,
        uint256 timestamp,
        Trigger trigger
    );

    error ZeroAddress();
    error IndexNotInitialized(uint256 indexId);
    error RebalanceNotDue(uint256 indexId);

    /**
     * @notice Constructs the keeper bound to IndexRegistry and IndexCalculator.
     * @param registry_ Deployed IndexRegistry address.
     * @param calculator_ Deployed IndexCalculator address.
     */
    constructor(address registry_, address calculator_) {
        if (registry_ == address(0) || calculator_ == address(0)) revert ZeroAddress();
        registry = IndexRegistry(registry_);
        calculator = IndexCalculator(calculator_);
    }

    /**
     * @notice Chainlink-Automation-compatible check for whether an index needs rebalancing.
     * @dev `checkData` must be `abi.encode(uint256 indexId)`. Returns `(false, "")` if the
     *      index is not initialized. Schedule condition is anchored to `lastRebalanceAt`
     *      (or `initializedAt` prior to the first rebalance). Read-only view.
     * @param checkData ABI-encoded uint256 indexId.
     * @return upkeepNeeded True if schedule interval elapsed OR drift threshold reached.
     * @return performData ABI-encoded indexId to forward to performUpkeep (empty if false).
     */
    function checkUpkeep(bytes calldata checkData)
        external
        view
        returns (bool upkeepNeeded, bytes memory performData)
    {
        uint256 indexId = abi.decode(checkData, (uint256));
        (bool due, ) = _evaluate(indexId);
        if (due) {
            return (true, abi.encode(indexId));
        }
        return (false, bytes(""));
    }

    /**
     * @notice Executes a verifiable, divisor-adjusted rebalance when due.
     * @dev Permissionless: re-verifies schedule/drift conditions on-chain and reverts if
     *      not due. Calls IndexCalculator.rebalance(indexId) so level remains continuous.
     *      Informational only — no value transfer or trading.
     * @param performData ABI-encoded uint256 indexId.
     */
    function performUpkeep(bytes calldata performData) external {
        uint256 indexId = abi.decode(performData, (uint256));
        if (!calculator.isInitialized(indexId)) revert IndexNotInitialized(indexId);

        (bool due, Trigger trigger) = _evaluate(indexId);
        if (!due) revert RebalanceNotDue(indexId);

        (
            uint256 levelBefore,
            uint256 levelAfter,
            uint256 divisorBefore,
            uint256 divisorAfter
        ) = calculator.rebalance(indexId);

        lastRebalanceAt[indexId] = uint64(block.timestamp);
        rebalanceCount[indexId] += 1;

        emit Rebalanced(
            indexId,
            levelBefore,
            levelAfter,
            divisorBefore,
            divisorAfter,
            block.timestamp,
            trigger
        );
    }

    /**
     * @notice Convenience view returning whether a rebalance is currently due for indexId.
     * @param indexId 1-based index identifier.
     * @return True if either schedule interval or drift threshold condition is met.
     */
    function rebalanceDue(uint256 indexId) external view returns (bool) {
        (bool due, ) = _evaluate(indexId);
        return due;
    }

    /**
     * @notice Returns the Unix timestamp when the next scheduled rebalance becomes due.
     * @dev Returns 0 if the index is not initialized.
     * @param indexId 1-based index identifier.
     * @return Timestamp of next scheduled rebalance.
     */
    function nextRebalanceAt(uint256 indexId) external view returns (uint256) {
        if (!calculator.isInitialized(indexId)) return 0;
        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint256 anchor = _lastAnchor(indexId);
        return anchor + uint256(cfg.rebalanceInterval);
    }

    function _lastAnchor(uint256 indexId) internal view returns (uint256) {
        uint256 lastReb = uint256(lastRebalanceAt[indexId]);
        if (lastReb != 0) return lastReb;
        return calculator.initializedAt(indexId);
    }

    function _evaluate(uint256 indexId) internal view returns (bool due, Trigger trigger) {
        if (!calculator.isInitialized(indexId)) {
            return (false, Trigger.SCHEDULE);
        }

        IndexRegistry.IndexConfig memory cfg = registry.getIndex(indexId);
        uint256 anchor = _lastAnchor(indexId);
        bool scheduleDue = block.timestamp >= anchor + uint256(cfg.rebalanceInterval);
        if (scheduleDue) {
            return (true, Trigger.SCHEDULE);
        }

        if (cfg.driftThresholdBps > 0 && calculator.driftBps(indexId) >= cfg.driftThresholdBps) {
            return (true, Trigger.DRIFT);
        }

        return (false, Trigger.SCHEDULE);
    }
}
