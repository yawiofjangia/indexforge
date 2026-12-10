// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPriceFeed} from "./IPriceFeed.sol";

/**
 * @title MockPriceFeed
 * @notice Testnet-only mock price oracle implementing IPriceFeed with 8-decimal prices.
 * @dev Informational infrastructure only — no value movement, no trading, no token issuance.
 *      Prices are manually seeded on Base Sepolia for deterministic demonstrations.
 *      Replace with a Chainlink AggregatorV3 adapter on mainnet (see IPriceFeed).
 */
contract MockPriceFeed is IPriceFeed {
    struct PriceData {
        uint256 price8;
        uint64 updatedAt;
        uint80 roundId;
    }

    address public immutable owner;
    mapping(bytes32 => PriceData) private _prices;

    event PriceUpdated(bytes32 indexed symbol, uint256 price8, uint256 updatedAt);

    error NotOwner();
    error ZeroPrice();
    error EmptySymbol();
    error LengthMismatch();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /**
     * @notice Sets the contract deployer as owner. Prices are seeded post-deploy.
     */
    constructor() {
        owner = msg.sender;
    }

    /**
     * @notice Records a mock 8-decimal price for a single constituent symbol.
     * @dev Owner-only. Reverts on empty symbol or zero price. Informational only.
     * @param symbol bytes32 constituent label (e.g., bytes32("AAPL")).
     * @param price8 Positive price scaled by 1e8.
     */
    function setPrice(bytes32 symbol, uint256 price8) external onlyOwner {
        _setPrice(symbol, price8);
    }

    /**
     * @notice Records mock 8-decimal prices for multiple constituent symbols in one call.
     * @dev Owner-only. Reverts on array length mismatch, empty symbol, or zero price.
     * @param symbols Array of bytes32 constituent labels.
     * @param prices8 Array of positive prices scaled by 1e8.
     */
    function setPrices(bytes32[] calldata symbols, uint256[] calldata prices8) external onlyOwner {
        uint256 len = symbols.length;
        if (len != prices8.length) revert LengthMismatch();
        for (uint256 i = 0; i < len; ++i) {
            _setPrice(symbols[i], prices8[i]);
        }
    }

    /**
     * @inheritdoc IPriceFeed
     */
    function getPrice(bytes32 symbol) external view override returns (uint256 price8, uint256 updatedAt) {
        PriceData memory d = _prices[symbol];
        return (d.price8, uint256(d.updatedAt));
    }

    /**
     * @inheritdoc IPriceFeed
     */
    function latestRoundData(bytes32 symbol)
        external
        view
        override
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        )
    {
        PriceData memory d = _prices[symbol];
        return (
            d.roundId,
            int256(d.price8),
            uint256(d.updatedAt),
            uint256(d.updatedAt),
            d.roundId
        );
    }

    function _setPrice(bytes32 symbol, uint256 price8) internal {
        if (symbol == bytes32(0)) revert EmptySymbol();
        if (price8 == 0) revert ZeroPrice();

        PriceData storage d = _prices[symbol];
        d.price8 = price8;
        d.updatedAt = uint64(block.timestamp);
        d.roundId += 1;

        emit PriceUpdated(symbol, price8, block.timestamp);
    }
}
