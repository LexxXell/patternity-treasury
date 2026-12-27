<!-- site-name: Patternity Treasury -->
<!-- site-tagline: A local desktop treasury for organizations, recoverable from one phrase. -->
<!-- site-status: Preview v0.5.3 -->
<!-- site-track: engineering -->
<!-- site-links: [User guide](docs/USER-GUIDE.md) [Security](docs/SECURITY.md) [Architecture](docs/ARCHITECTURE.md) -->
<!-- site-image: ![Overview of a testnet treasury](docs/images/overview.png) -->
<!-- site-landing: treasury -->

![Patternity Treasury](docs/images/banner.svg)

# Patternity Treasury

<!-- site-description -->
A desktop application that keeps the funds of an organization separated by project.
One recovery phrase restores the wallet and its published projects, funding sources and notes.
Dash is the only supported blockchain today.
<!-- /site-description -->

It is free: no subscriptions and no service fees. There is no server, no account and no telemetry.

[Download](https://github.com/LexxXell/patternity-treasury/releases/tag/v0.5.3) ·
[User guide](docs/USER-GUIDE.md) ·
[Recovery](docs/RECOVERY.md) ·
[Security](docs/SECURITY.md) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Sharing](docs/SHARING.md) ·
[Changelog](CHANGELOG.md)

![Overview of a testnet treasury](docs/images/overview.png)

## Status

| | |
| --- | --- |
| Version | v0.5.3, preview |
| Testnet | All functions. The Data Contract is registered |
| Mainnet | Payments and local records, not tested with real funds. Publishing of records needs a Data Contract, which is not registered |
| Review | By the author and by another AI model. No independent audit |
| Earlier builds | Not compatible, see the [changelog](CHANGELOG.md) |

Do not keep significant funds in it before an independent review.

---

<!-- site-section -->
## What it does

- **Separates projects.** Every project owns a BIP44 account. Its coins and its
  change stay in that account, unless you confirm a payment that combines projects.
- **Explains the history.** Payments show the other side, a category and a note.
  Reports are exported to CSV.
- **Knows where money comes from.** A project has any number of funding sources: Dash DAO
  proposals, grants, donations, investments, clients. Each counts what its address received.
- **Registers `.dash` names.** Each project owns its names through an identity of its
  own. A name points to that identity, not to a payment address.
- **Encrypts records before publishing.** Projects, labels, notes, funding sources and
  contacts are stored on Dash Platform as ciphertext.
- **Remembers recipients.** Contacts are encrypted with a key of their own, and a similar
  looking address gets a warning.
- **Shows the treasury to others.** A link opens it for reading in a browser. A trial, testnet only.
- **Sets dust aside.** Coins below 0.0001 DASH from strangers are never spent, so they
  can not be used to link addresses.
<!-- /site-section -->

<!-- site-section -->
## How it works

![The window, the main process, the keys and the network](docs/images/architecture.svg)

| Part | Responsibility |
| --- | --- |
| Dash Core | The only truth about money. Balances and history are never copied to Platform |
| Dash Platform | Encrypted records of the organization, and public `.dash` names |
| [NDK-1](https://github.com/Patternity/ndk) | Derives the encryption keys from the same recovery phrase |
| This computer | Holds the phrase encrypted with the master password, signs everything locally |

The number of records, their approximate size and the time of every change are public.
<!-- /site-section -->

<!-- site-section -->
## Install

Packages are attached to
[release v0.5.3](https://github.com/LexxXell/patternity-treasury/releases/tag/v0.5.3).

| System | File |
| --- | --- |
| Windows, x64 | `patternity-treasury-0.5.3-x64-setup.exe` |
| macOS, Apple Silicon | `patternity-treasury-0.5.3-mac-arm64.dmg` |
| macOS, Intel | `patternity-treasury-0.5.3-mac-x64.dmg` |
| Linux, x64 | `patternity-treasury-0.5.3-x86_64.AppImage` or `patternity-treasury-0.5.3-amd64.deb` |

The packages have no publisher certificate, so Windows and macOS show a warning.
Compare the file with `SHA256SUMS` of the release before the first start. The
[user guide](docs/USER-GUIDE.md#install) describes the steps for each system.

Start with testnet: its coins have no value.
<!-- /site-section -->

<!-- site-section -->
## What is not finished

- No independent security audit.
- No Data Contract on mainnet: records stay on the computer and in backups there.
- One blockchain. The code is prepared for others, see [Architecture](docs/ARCHITECTURE.md#blockchains), none is implemented.
- No hardware wallets and no multisignature.
- No Platform tokens, Platform address payments or shielded transfers.
- No publisher certificates for Windows and macOS.
<!-- /site-section -->

---

## Documents

| Document | Content |
| --- | --- |
| [User guide](docs/USER-GUIDE.md) | Installation, projects, payments, publishing, names, PIN |
| [Recovery and backups](docs/RECOVERY.md) | What the phrase restores, what it does not, the three backup files |
| [Security](docs/SECURITY.md) | Protection, self-review, limits, how to report a vulnerability |
| [Sharing](docs/SHARING.md) | Links that open the treasury for reading |
| [Architecture](docs/ARCHITECTURE.md) | Layers, blockchains, derivation, Data Contract, synchronization, fees |
| [Donations](docs/DONATIONS.md) | How the recipient of voluntary donations is verified |
| [Release readiness](docs/RELEASE-READINESS.md) | Feature freeze, blockers, known limitations |
| [Development](docs/DEVELOPMENT.md) | Build, checks, releases, conventions |
| [Third-party code](docs/THIRD_PARTY.md) | Components and licenses |
| [Changelog](CHANGELOG.md) | Changes by version |

Screenshots show a testnet wallet. Its coins have no value, its names are examples.

## License

[MIT](LICENSE). Components keep their own licenses, see
[Third-party code](docs/THIRD_PARTY.md). The Patternity mark is not covered by the
license and belongs to Patternity.

---

© Patternity
