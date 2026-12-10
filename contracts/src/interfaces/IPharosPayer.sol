// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice One call inside a Pharos sponsored transaction (type 0x53).
struct Call {
    address to;
    uint256 value;
    bytes data;
}

/// @notice What the node tells a contract payer about a sponsored transaction it is asked to pay for.
/// @dev Field order and types are fixed by the Pharos sponsored-transaction spec. Do not reorder.
struct PaymentContext {
    uint256 chainId;
    address sender;
    uint64 nonce;
    uint64 gasLimit;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;
    Call[] calls;
    bytes payerData;
}

/// @title IPharosPayer
/// @notice The interface a contract must implement to pay gas for Pharos sponsored transactions.
/// @dev The node calls `willPay` with `msg.sender` set to the transaction's sender. Returning `true`
/// means "I pay". Any state written during an approving `willPay` is kept even if the transaction body
/// later reverts; a `false` return or a revert rolls those writes back. The function selector, which is
/// also the ERC-165 interface id, is 0x1e0cf379.
interface IPharosPayer {
    function willPay(PaymentContext calldata ctx) external returns (bool);
}

/// @notice The parts of the Pharos SponsorRegistry that a payer contract uses to manage its gas vault.
interface ISponsorRegistry {
    /// @notice Lock native coin as the caller's gas vault. The registry first checks the caller's ERC-165.
    function lock() external payable;
    /// @notice Highest gas price the vault will pay. Must be set before `lock`.
    function setMaxGasPrice(uint256 maxGasPrice) external;
    /// @notice Start an exit. `amount` must equal the full locked balance.
    function withdraw(uint256 amount) external;
    /// @notice Finish an exit after the withdrawal delay (256 blocks on Atlantic).
    function claim() external;
    function lockedBalanceOf(address payer) external view returns (uint256);
    function maxGasPriceOf(address payer) external view returns (uint256);
    function withdrawalOf(address payer) external view returns (uint256 amount, uint256 readyBlock);
}
