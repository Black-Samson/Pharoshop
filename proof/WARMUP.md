# Official warmup (rules §3, Step 1)

Sent by account **C** `0xf1B859a703177ca6EAbA8C46d68a5FB52CdF9ecC` through the permissionless **FaucetSponsor** `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`, on 2026-12-11.
The wallet was already activated (`isExist = true`). Both transactions call `FaucetSponsor.currentPeriod()` (read-only, value 0) at 1 gwei.

FaucetSponsor reserves `gasLimit × maxFeePerGas` from the sender's daily allowance (0.01 PHRS). Step 1 uses a large gas
limit, so it reserves almost all of it while the vault pays only the gas used. Step 2 then asks for more than is left and is refused.

| Step | Tx | Block | Gas limit | Status | Gas used | Fee | Sender balance change | Faucet vault change | Allowance change | Paid by |
|---|---|---|---|---|---|---|---|---|---|---|
| 1. valid sponsored tx | [0xdb00e522…](https://atlantic.pharosscan.xyz/tx/0xdb00e5225a0a5f3bbb1e30096330621ff7981167814816bf30d6df8e26ab81b2) | 34401890 | 9950000 | success | 60527 | 0.000060527 PHRS | 0 PHRS | -0.000060527 PHRS | -0.00995 PHRS | **sponsor (FaucetSponsor vault)** |
| 2. intentionally refused | [0x6b81f086…](https://atlantic.pharosscan.xyz/tx/0x6b81f0868e35b801865063f5f4931121783f8f9a61dc801e5b638106e9b29b01) | 34401907 | 100000 | reverted | 34942 | 0.000034942 PHRS | -0.000034942 PHRS | 0 PHRS | 0 PHRS | **sender** |

- **Valid:** the sender's balance didn't change, and the FaucetSponsor vault dropped by exactly the fee (the only sponsored tx naming it in that block). The allowance dropped by the full reservation, not the fee.
- **Refused:** included with status 0. The sender paid the gas used, and the vault and allowance didn't change. This is expected protocol behaviour (rules §2), not a discrepancy.

Sender balance: 0.016150877 PHRS before, 0.016115935 PHRS after. Re-check: `npm run verify-proof`.
