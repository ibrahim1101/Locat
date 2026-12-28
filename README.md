# Locat

**A self-hosted, multi-platform digital workspace — built for control, connectivity, and a more cohesive experience across devices.**

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
![Status](https://img.shields.io/badge/status-active%20development-amber)
![Platforms](https://img.shields.io/badge/platforms-Web%20%7C%20Windows%20%7C%20Android-informational)

> **Development status:** Locat is evolving rapidly. The repository contains working implementations, experimental features, and older modules undergoing redesign or retirement. Version 1.0.0 is in preparation; this is **not** a production-readiness or general-availability claim.

## Overview

Locat is an independent open-source project exploring how personal services, devices, files, accounts, and self-hosted applications can work together through one coherent interface. Rather than treating each platform as an unrelated product, Locat uses a shared web experience, a Node.js server, and native application shells for desktop and Android.

The project prioritizes **self-hosting, ownership of data, clear permissions, cross-device access, and thoughtful interface design**. Its UI is undergoing a substantial redesign toward a more polished, minimal, responsive experience.

## Project at a glance

| Area | Implementation / direction |
| --- | --- |
| Web application | React, TypeScript, Vite, responsive interface |
| Local backend | Node.js server, account and administration APIs |
| Windows desktop | Tauri v2 shell, WebView2, tray integration, local-server workflow |
| Android | Native Android wrapper with server connection and platform integrations |
| Self-hosting | Local Windows/Linux hosting, Raspberry Pi guidance, Docker templates |
| Administration | Server setup, accounts, invitations, permissions, audit and backup workflows |
| Optional integrations | Private Matrix messaging experiments and supporting services |
| Quality | TypeScript checks, ESLint, Vitest, Node test runner, Playwright browser tests |

**Feature maturity varies.** A directory or implementation in this repository does not imply that the feature has passed release testing.

## Product direction

Locat is being developed as a unified personal platform with an emphasis on:

- **One experience across devices:** web, Windows, and Android clients built around a common application.
- **Self-hosted infrastructure:** operate your own server on supported machines instead of requiring a centrally hosted account.
- **Account-aware access:** explicit onboarding, server administration, approved resources, and user permissions.
- **Practical cross-device workflows:** tools that are useful on a local network and, where configured securely, across private networks.
- **Interface quality:** responsive layouts, accessible navigation, polished transitions, and a consistent visual language.
- **Maintainability:** modular development, automated checks, documentation, and careful release validation.

### Legacy and transitional functionality

Earlier Locat iterations included **Cinema, Media, and Remote** modules. Some related code and documentation remain in the repository while the product scope is being revised. These should be treated as **legacy or transitional**, not promises of inclusion in the next release. The current codebase may still expose older screens and APIs.

Other areas, including messaging and advanced integrations, are experimental and have documented limitations. See the linked technical documentation before deploying or depending on a particular capability.

## Architecture

```text
                  ┌───────────────────────────┐
                  │       Locat clients       │
                  │ Web · Windows · Android   │
                  └─────────────┬─────────────┘
                                │
                        HTTPS / local API
                                │
                  ┌─────────────▼─────────────┐
                  │     Locat Node server     │
                  │ Sessions · Admin · APIs   │
                  └─────────────┬─────────────┘
                                │
                   ┌────────────┴────────────┐
                   │                         │
             Local storage          Optional services
             and host config        and integrations
```

Deployment options, access controls, and supported integrations depend on the host environment and configuration. Do not expose a development server directly to the public internet.

## Repository guide

| Location | Purpose |
| --- | --- |
| `src/` | React application source |
| `server/` | Node.js backend and server-side tooling |
| `android/` | Android client and build instructions |
| `desktop/` | Windows desktop application based on Tauri |
| `deploy/` | Deployment resources, including Raspberry Pi guidance |
| `docs/` | Architecture, operations, security, and feature documentation |
| `browser-tests/` | Browser test resources |
| `compose*.yml` | Container deployment templates |

## Getting started

**Prerequisites:** Node.js **24+** and npm. Additional tools are required for native desktop or Android builds.

Clone and run the application:

```bash
git clone https://github.com/ibrahim1101/Locat.git
cd Locat
npm ci
npm run build
npm start
```

For the built local server, open **http://127.0.0.1:8787**.

For frontend development, run these in separate terminals:

```bash
npm run dev
```

```bash
npm run dev:server
```

Local development and external hosting have different security requirements. Consult [self-hosting instructions](docs/SELF_HOSTING.md) before allowing other devices to connect.

### Development checks

```bash
npm run check
npm run lint
npm run test:all
npm run build
```

Additional test commands:

```bash
npm run test:browser
npm run test:matrix
```

Some acceptance tests require a configured environment or optional services; do not interpret their presence as universal feature support.

## Platform setup

- **Web and server:** [Self-hosting guide](docs/SELF_HOSTING.md)
- **Windows:** [Desktop setup and build](desktop/README.md)
- **Android:** [Android client guide](android/README.md)
- **Raspberry Pi:** [Pi deployment guide](deploy/README-PI.md)

The Windows installer has been built locally, but clean-machine distribution testing is still needed. Android build and connectivity requirements are documented separately.

## Security and privacy

Locat is designed around operator-controlled infrastructure, but **self-hosted does not automatically mean secure**. Before use outside a trusted development environment:

- Configure HTTPS with certificates trusted by your clients.
- Restrict network exposure and avoid publishing development endpoints.
- Review account registration, invitations, resource permissions, and administrator access.
- Back up the server database and separately protect any host files and certificates.
- Review the limitations and outstanding hardening work in the self-hosting documentation.

Experimental features should not be relied upon for sensitive or critical workloads without independent validation.

## Roadmap and release philosophy

The immediate priorities are to refine the product scope, modernize the UI/UX, improve Android and desktop reliability, strengthen test coverage, and prepare a coherent first public release. The roadmap is directional, not a guaranteed delivery schedule.

The goal is a **well-integrated, dependable experience**, rather than a long list of disconnected features.

## Contributing

Locat is an independently maintained project. Bug reports, reproducible issues, documentation improvements, testing feedback, and well-scoped contributions are welcome.

Before contributing, review the relevant platform documentation and run the available checks. For major feature changes, open an issue to discuss the proposed direction first.

## License

Licensed under the [GNU General Public License v3.0](LICENSE).

---

**Maintained by [Shaik Ibrahim](https://github.com/ibrahim1101)** · [Repository](https://github.com/ibrahim1101/Locat)
