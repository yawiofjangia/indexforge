// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IIndexCalculator} from "../IIndexCalculator.sol";

/**
 * @title IndexLevelConsumer
 * @notice Minimal third-party consumer example composing with IndexForge via IIndexCalculator.
 * @dev Informational example only — e.g., an analytics or risk-monitoring dashboard backend
 *      recording auditable on-chain index level and drift checkpoints. Moves no value, holds
 *      no custody, contains no trading hooks, and executes no payout logic.
 */
contract IndexLevelConsumer {
    struct Checkpoint {
        uint256 level;
        uint16 driftBps;
        uint64 timestamp;
        address caller;
    }

    IIndexCalculator public immutable calculator;

    mapping(uint256 => Checkpoint) private _latest;
    mapping(uint256 => uint256) public checkpointCount;

    event CheckpointRecorded(
        uint256 indexed indexId,
        uint256 indexed checkpointNumber,
        uint256 level,
        uint16 driftBps,
        uint256 timestamp,
        address indexed caller
    );

    error ZeroAddress();

    /**
     * @notice Binds this consumer example to a deployed IIndexCalculator instance.
     * @param calculator_ Address of the deployed IndexCalculator contract.
     */
    constructor(address calculator_) {
        if (calculator_ == address(0)) revert ZeroAddress();
        calculator = IIndexCalculator(calculator_);
    }

    /**
     * @notice Permissionlessly reads the live level and drift for an index and stores a checkpoint.
     * @dev Informational audit log only — no funds move, no trading or settlement occurs.
     * @param indexId 1-based index identifier registered in IndexRegistry.
     * @return level Live 18-decimal index level at this block.
     * @return drift Maximum constituent weight drift in basis points at this block.
     * @return checkpointNumber Sequential 1-based checkpoint counter for indexId.
     */
    function checkpoint(uint256 indexId)
        external
        returns (uint256 level, uint16 drift, uint256 checkpointNumber)
    {
        level = calculator.computeLevel(indexId);
        drift = calculator.driftBps(indexId);

        checkpointNumber = ++checkpointCount[indexId];
        _latest[indexId] = Checkpoint({
            level: level,
            driftBps: drift,
            timestamp: uint64(block.timestamp),
            caller: msg.sender
        });

        emit CheckpointRecorded(
            indexId,
            checkpointNumber,
            level,
            drift,
            block.timestamp,
            msg.sender
        );
    }

    /**
     * @notice Returns the most recently recorded checkpoint for an index.
     * @dev Returns a zeroed Checkpoint struct if no checkpoint has been recorded yet.
     * @param indexId 1-based index identifier.
     * @return Latest stored Checkpoint struct.
     */
    function latestCheckpoint(uint256 indexId) external view returns (Checkpoint memory) {
        return _latest[indexId];
    }
}
