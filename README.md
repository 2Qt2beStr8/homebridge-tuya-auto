# homebridge-tuya-auto

Homebridge dynamic platform plugin for Tuya devices. Devices are detected automatically from the Tuya device schema (DP codes, types, scale), so no per-device overrides are needed.

> Status: early scaffold (0.1.0-beta). Cloud client, rule engine, MQTT and local LAN control are in development.

## Goals

- Automatic detection by DP codes instead of Tuya categories (for example `temp_current` and `va_temperature` are both a temperature sensor).
- Scaling taken from the device schema, no `onGet` snippets.
- Hybrid design: local LAN control where possible, cloud MQTT for sleeping battery devices.
- Meets the Verified By Homebridge requirements: dynamic platform, Plugin Settings GUI, no analytics, files only in the Homebridge storage directory, errors caught and logged.

## Requirements

- Node.js 22, 24 or 26
- Homebridge 1.8 or 2.x
- A Tuya IoT Platform cloud project linked to your Smart Life or Tuya Smart app account

## Security

Credentials and local keys are never logged and never stored outside the Homebridge storage directory. Do not post device lists or local keys in issues.

## License

MIT
