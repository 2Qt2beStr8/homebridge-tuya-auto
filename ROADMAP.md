# Roadmap

This roadmap describes the direction of Tuya Auto. Priorities may change as beta feedback and real-device reports come in.

## Current focus

- [x] **Diagnostic export:** a per-device Homebridge UI export is implemented. It includes schema, data-point names/types and the Thing Model where available, with credentials, identifiers, live values, local keys and network details excluded. Real Homebridge UI validation remains part of beta testing.
- [ ] **Reliability:** make offline-device behaviour predictable, keep retries bounded where repeated attempts cannot help, and make logs explain whether a value is current, stale or unknown. Review pump/valve shutdown behaviour only when a concrete safety or reliability improvement is demonstrated.
- [ ] **Maintainability:** continue small, behaviour-preserving extractions from the largest modules, with regression tests and CI before merge.
- [ ] **Smart Life / Tuya Smart QR login:** the official Tuya Device-Sharing SDK provides a QR authorization path without a user-created IoT project. It uses a separate encrypted account API, so token storage, refresh, device/schema/status/command mapping and compatibility limits must be implemented and tested before it can replace the existing cloud login.
- [ ] **Real-device coverage:** expand the confirmed compatibility list from reproducible reports by device model, firmware and tested functions.

## Beta validation

The README's [supported device table](README.md#supported-device-types) records what has actually been tested. A successful CI run or a successful test on one model does not establish compatibility with every device in that category.

When reporting a device, include the Tuya category/product, firmware if known, plugin/Homebridge/Node versions, the functions tested and relevant redacted logs. Never publish Access Secrets, passwords, tokens, local keys, account identifiers or private network details.

## Release policy

- Beta releases are for gathering feedback and validating real devices.
- Stable 1.4.0 follows only after the planned reliability and diagnostic work is complete and beta feedback has been assessed.
- Features marked experimental remain opt-in until real-device coverage supports broader claims.
