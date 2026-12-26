# Development

## Requirements

Node.js 22 or newer. Releases are built with Node.js 24.

```bash
npm install
npm run dev          # development, reloads on changes
npm run build        # type check and production build in out/
npm run build:linux  # AppImage and deb in dist/, also build:win and build:mac
```

---

## Checks

| Command | What it checks | Network |
| --- | --- | --- |
| `npm run typecheck` | Types of the main process and of the window | no |
| `npm test` | Keys, vault, ledger, payments, recovery, PIN, routes | no |
| `npm run test:app` | The built application through its window: creation, opening, isolation, secrets on the disk | no |
| `npm run contract:validate` | Schema, and the contract registered on testnet | testnet |

`scripts/e2eApp.ts` takes a file with a testnet phrase as the second argument and then
also checks a restored treasury. `E2E_SCALE=1.25` repeats it on a scaled display.

`scripts/e2eShare.ts` checks links, contacts, funding sources and a donation between two test
treasuries, see its first lines.

`scripts/e2eTestnet.ts` repeats the complete scenario with real testnet transactions.
It needs a phrase with about 0.4 tDASH in a file.

Rules for tests:

- Only phrases that were created for tests. Never a phrase that holds real funds.
- No mainnet transactions, identities or contracts.
- A phrase is never an argument or an environment variable, only a file outside of the repository.

---

## Layout

```text
src/main/          keys, files, network, use cases
src/main/blockchains/  adapter of each blockchain, only Dash today
src/viewer/        page that opens a treasury for reading
src/preload/       one typed bridge to the window
src/renderer/      interface, without network and Node.js
src/shared/        types, money, Data Contract, constants
scripts/           checks of the application, registration of the contract
tests/             unit tests and frozen vectors
docs/              documents and images
vendor/            NDK-1 implementation, not on npm
```

[Architecture](ARCHITECTURE.md) describes the layers. A controller owns the order of the
steps of a use case, a service gives small primitives and knows no use case.

---

## Changes that break recovery

The following is frozen. A change makes published records or funds unreachable:

- derivation paths and the index of a project;
- NDK-1 descriptors;
- the layout and the authenticated context of an encrypted payload;
- record identifiers;
- names of record kinds and their fields. A funding source is stored as `proposal`.

`tests/crypto.test.ts` checks them against fixed values. A change of meaning needs a new version next to the old one,
as in the versioning rules of [Patternity](https://github.com/Patternity/meta).

---

## Release

1. Set the version in `package.json` and `package-lock.json`.
2. Add a section to [CHANGELOG.md](../CHANGELOG.md). It becomes the text of the release.
3. Update the version in `README.md` and `docs/USER-GUIDE.md`.
4. Push the tag `v<version>`.

`.github/workflows/release.yml` tests and builds the packages on Windows, Linux and both
macOS processors, starts the packaged application on Windows and macOS, and publishes the
files with `SHA256SUMS`.

---

End of document.

## Viewer

`src/viewer` is a static page that reuses the pages, controllers and services of the application. `vite.viewer.config.ts` replaces the Node.js modules with `nodeCrypto.ts` (only decryption and hashes) and `nodeFiles.ts` (refuses everything).

```sh
npm run build:viewer                                          # out/viewer, relative paths, works below any address
npx tsx scripts/e2eViewer.ts <screenshots> <links.json>       # made by e2eShare.ts, see docs/SHARING.md
```
