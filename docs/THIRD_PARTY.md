# Third-party code

| Component | License | Use |
|---|---|---|
| `@lexxxell/named-deterministic-keys` | MIT | NDK-1 derivation, vendored in `vendor/` because it is not on npm |
| `dash-platform-sdk`, `dash-core-sdk` (pshenmic) | MIT (repositories); the npm manifest of `dash-core-sdk` says ISC, that of `dash-platform-sdk` names none | Platform and Core access |
| `pshenmic-dpp` | ISC | Platform protocol, native and WebAssembly |
| `@noble/*`, `@scure/*` | MIT | Hashes, curves, BIP32, BIP39 |
| `zod`, `qrcode`, `react`, `electron` | MIT | Validation, QR codes, interface, runtime |

Adapted from Dash Desktop Wallet (MIT, pshenmic): the set of identity keys and
their paths, the format of the asset lock, `build/pruneForeignBinaries.cjs`.

The Patternity mark belongs to Patternity.
