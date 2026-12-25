# Patternity Treasury

A local desktop treasury for an organization on Dash. One recovery phrase
restores the wallet, the projects, the addresses, the proposals and the notes.
There is no server, no account and no telemetry.

- **Dash Core** is the truth about money. Balances and history are never copied to Platform.
- **Dash Platform** keeps the names, labels and notes, encrypted on your computer.
- **NDK-1** derives the encryption keys from the same recovery phrase.

> Version 0.1. The code had only the review of its own author, see
> [docs/SECURITY.md](docs/SECURITY.md). Do not keep significant funds in it before
> an independent review.

## Run

Node.js 22 or newer.

```bash
npm install
npm run dev          # development
npm run build:linux  # AppImage and deb in dist/
```

Packages for Windows, macOS and Linux are built by `.github/workflows/release.yml` from a
tag `v*` and attached to the release.

## Checks

```bash
npm run typecheck
npm test                    # no network, public test phrases
npm run test:app            # drives the built application without a window
npm run contract:validate   # schema, and the contract on the network
```

`scripts/e2eTestnet.ts` repeats the complete scenario on testnet, it needs a
phrase with about 0.4 tDASH in a file.

## Documents

- [Architecture](docs/ARCHITECTURE.md): layers, derivation, contract, synchronization, fees
- [Recovery and backups](docs/RECOVERY.md)
- [Security](docs/SECURITY.md): protection, audit, limits
- [Third-party code](docs/THIRD_PARTY.md)
