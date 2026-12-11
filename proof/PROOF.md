# PharoShop on-chain proof

Network: Pharos Atlantic (chain 688689). PharoShopSponsor: [`0x344d7d63c90c2853f293eaec7f0592a1821c0d2d`](https://atlantic.pharosscan.xyz/address/0x344d7d63c90c2853f293eaec7f0592a1821c0d2d).
ChallengeSponsor: [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B). Plan: `docs/ONCHAIN_PLAN.md`. Fees: `FEE_ATTRIBUTION.md`.

| Step | What | From | Expected | Result | Tx |
|---|---|---|---|---|---|
| P1 | deploy PharoShopSponsor (operator = C) | C | — | success | [0xcbdd317e…](https://atlantic.pharosscan.xyz/tx/0xcbdd317e46038748c507989847b7a36ec94c5364d25cb2d0518b14b123dede0c) |
| P2 | registerShop "Shop A - Lagos provisions" (payout + pass signer = owner, budget 0.01 PHRS/day, 5 actions/customer/day) | C | — | success | [0x12ecbf03…](https://atlantic.pharosscan.xyz/tx/0x12ecbf03887a6d5b9f6e7ff1c90453527e5f04c38a1e77a42b9ab48e792addee) |
| P3 | registerShop "Shop B - phone repairs" (payout + pass signer = owner, budget 0.0002 PHRS/day, 5 actions/customer/day) | C | — | success | [0x65169f7f…](https://atlantic.pharosscan.xyz/tx/0x65169f7fca84ac1096462ef6ae7d7bccc79abcbeb267ba158886fe33f8366f28) |
| P4 | A asks willPay for activate at Shop A with its own pass | A | approved | approved | [0x92e7341f…](https://atlantic.pharosscan.xyz/tx/0x92e7341feefdb5b031884d67bfdfba61f0f09077ce0ae2c20aba9d7da8e78848) |
| P5 | C asks willPay for activate at Shop A carrying A's pass (identity) | C | BadVoucher | refused | [0xdde60a34…](https://atlantic.pharosscan.xyz/tx/0xdde60a346850e0d7a08211f287280cf1228b380eb73fff15031c9fd169459636) |
| P6 | A asks willPay for a call to USDC transfer (call isolation) | A | TargetNotAllowed | refused | [0xcb885da4…](https://atlantic.pharosscan.xyz/tx/0xcb885da46711d3f6f29050ea92eea836c5355166fc8cf112f9ff51d3c188f58e) |
| P7 | A asks willPay with gasLimit 300,001 (gas cap) | A | GasLimitTooHigh | refused | [0x9cd3dfbd…](https://atlantic.pharosscan.xyz/tx/0x9cd3dfbd7ce58041af50d8f1c9a2c30c3f979c4da1a03d98ced7119d0f6c1fd7) |
| P8 | A asks willPay for activate at Shop B (uses Shop B's whole day budget) | A | approved | approved | [0xcfc34d94…](https://atlantic.pharosscan.xyz/tx/0xcfc34d941e8fd473ee050367847e8dc9ce71f2d62981920d6456e8fa76371ff8) |
| P9 | A asks again at Shop B (shop budget) | A | ShopBudgetExhausted | refused | [0xceda66f9…](https://atlantic.pharosscan.xyz/tx/0xceda66f96dda0da758bb32d3b4a3f80b6d385a63202d0f74cf03d75e96bf9378) |
| P10 | A asks again at Shop A (Shop A unaffected by Shop B) | A | approved | approved | [0xa6cbda61…](https://atlantic.pharosscan.xyz/tx/0xa6cbda619ab59e986d9f5f95a369c9412dba128d2a6900acd3dd8b1eb9943526) |
| S1 | A run(1): approved baseline | A | Approved | approved | [0x16032d54…](https://atlantic.pharosscan.xyz/tx/0x16032d5425ac2c44f2441c3ae5c93e51f73d00e888610afd92f1286fb2eae61c) |
| S2 | BOUNDARY identity: C run(1) with payerData claiming to be A | C | InsufficientBudget | declined | [0x33777c42…](https://atlantic.pharosscan.xyz/tx/0x33777c429612b86e03ad9727f0de78827756be95216687e0a5b4af24b0d988dc) |
| S3 | BOUNDARY call isolation: A calls ping() instead of run() | A | WrongSelector | declined | [0xcd662b34…](https://atlantic.pharosscan.xyz/tx/0xcd662b34d553404ad5af655134a174df14f30794e3caccbaaf556359d9e8d803) |
| S4 | BOUNDARY gas cap: A run(1) with gasLimit 300,001 | A | GasLimitTooHigh | declined | [0x20054c8e…](https://atlantic.pharosscan.xyz/tx/0x20054c8ec6e33078e5e61c854a3dbcb109ec8aecc6a9c00f234c189e8b47c346) |
| S5 | BOUNDARY value: A run(1) sending 1 wei | A | NonZeroValue | declined | [0xb39ce173…](https://atlantic.pharosscan.xyz/tx/0xb39ce173bfbcc242deeeaf8b7d55bcb3038c467694e54740d14243658afddb5a) |
| S6 | A run(0): approved, then ReferenceApp reverts (ZeroInput) | A | Approved | approved, app reverted | [0xb6a636d0…](https://atlantic.pharosscan.xyz/tx/0xb6a636d0716c5fa46c13355696e7ae163be9575255f41906578ff601dcf8eef2) |
| S7 | CONTROL: B run(1), after all boundaries | B | Approved | approved | [0xf245b8a6…](https://atlantic.pharosscan.xyz/tx/0xf245b8a6b353a1eb2515a6055c60474b0c459bddef0bf3d73920db1fb3bdf567) |

Snapshots: `snapshots/before-proof.json` (block 34393087), `snapshots/after-proof.json` (block 34394324).
Quota reconciliation: A ✔, B ✔, C ✔.
