// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Stand-in for the Pharos SponsorRegistry vault functions. Test only.
/// @dev Copies the documented rules: a contract payer must pass three ERC-165 probes (30,000 gas each)
/// before `lock`, the max gas price must be set before `lock`, exits are full-balance only, and a claim
/// waits 256 blocks. It does not run sponsored transactions; tests call `willPay` directly instead.
contract MockSponsorRegistry {
    uint256 public constant WITHDRAW_DELAY_BLOCKS = 256;

    mapping(address => uint256) public lockedBalanceOf;
    mapping(address => uint256) public maxGasPriceOf;
    mapping(address => uint256) private _pendingAmount;
    mapping(address => uint256) private _readyBlock;

    error ProbeFailed(bytes4 interfaceId);
    error MaxGasPriceNotSet();
    error NotFullBalance();
    error NothingToClaim();
    error TooEarly();

    function setMaxGasPrice(uint256 maxGasPrice) external {
        maxGasPriceOf[msg.sender] = maxGasPrice;
    }

    function lock() external payable {
        if (msg.sender.code.length > 0) {
            if (!_probe(msg.sender, 0x01ffc9a7)) revert ProbeFailed(0x01ffc9a7);
            if (_probe(msg.sender, 0xffffffff)) revert ProbeFailed(0xffffffff);
            if (!_probe(msg.sender, 0x1e0cf379)) revert ProbeFailed(0x1e0cf379);
        }
        if (maxGasPriceOf[msg.sender] == 0) revert MaxGasPriceNotSet();
        lockedBalanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 amount) external {
        if (amount == 0 || amount != lockedBalanceOf[msg.sender]) revert NotFullBalance();
        lockedBalanceOf[msg.sender] = 0;
        _pendingAmount[msg.sender] = amount;
        _readyBlock[msg.sender] = block.number + WITHDRAW_DELAY_BLOCKS;
    }

    function claim() external {
        uint256 amount = _pendingAmount[msg.sender];
        if (amount == 0) revert NothingToClaim();
        if (block.number < _readyBlock[msg.sender]) revert TooEarly();
        _pendingAmount[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "send failed");
    }

    function withdrawalOf(address payer) external view returns (uint256 amount, uint256 readyBlock) {
        return (_pendingAmount[payer], _readyBlock[payer]);
    }

    function _probe(address payer, bytes4 interfaceId) internal view returns (bool) {
        (bool ok, bytes memory ret) =
            payer.staticcall{gas: 30_000}(abi.encodeWithSelector(0x01ffc9a7, interfaceId));
        return ok && ret.length == 32 && abi.decode(ret, (bool));
    }
}
