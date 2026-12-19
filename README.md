# homebridge-tuya-auto

[Homebridge](https://homebridge.io) dynamic platform plugin for smart devices that work with the Tuya cloud (for example in the Smart Life or Tuya Smart app). The plugin reads the device schema from the cloud and works out by itself what each device can do, so no per-device overrides are needed.

> **Status: early beta (0.1.0-beta).** The plugin currently logs in to the Tuya cloud, reads your devices and detects their capabilities. HomeKit accessories, live updates over MQTT and local LAN control are in development.

## How it works

- Devices are detected by their DP codes and schema, not by the Tuya category. For example `temp_current` and `va_temperature` are both recognised as a temperature sensor.
- Value scaling (for example tenths of a degree) is read from the device schema, so no `onGet` snippets are needed.
- Codes the plugin does not know yet are listed once in the log, so support for new devices can be added quickly.
- Planned: a hybrid design with local LAN control where possible and cloud MQTT for sleeping battery devices.

## Requirements

- Node.js 22, 24 or 26
- Homebridge 1.8 or 2.x
- A free account on the [Tuya IoT Platform](https://iot.tuya.com) with a cloud project of type Smart Home, linked to your Smart Life or Tuya Smart app account

## Setup

1. On the Tuya IoT Platform create a cloud project and choose the data center where your app account is located.
2. Link your app account to the project (Devices, Link App Account).
3. Subscribe the project to the APIs Authorization Token Management, Device Status Notification and IoT Core. The IoT Core trial subscription has to be renewed from time to time.
4. Install this plugin in the Homebridge UI and enter Access ID, Access Secret, country code, app account, password and app type in the plugin settings.

Use your app account, not your Tuya IoT Platform developer login. Instead of the password you can also enter its MD5 hash.

## Troubleshooting

Turn on `Debug logging` in the plugin settings and restart Homebridge. The log then shows every request path and the detected capabilities of every device.

When you report an issue, remove sensitive data from logs and device lists first: local keys, user IDs, IP addresses, coordinates, tokens and passwords.

## Disclaimer

- This is an independent community project. It is not affiliated with, authorized, maintained, sponsored or endorsed by Tuya Inc. (Tuya Smart Inc.), Apple Inc. or the Homebridge project.
- Tuya and Smart Life are trademarks of their respective owners. Apple, HomeKit and Home are trademarks of Apple Inc. Homebridge is a project of its respective community. All names are used only to describe compatibility. No logos or artwork of these companies are used.
- You need your own Tuya IoT Platform account. Its terms of use apply to your use of the Tuya cloud.
- The software is provided "as is", without warranty of any kind, and you use it at your own risk. See the LICENSE for details.

## License

MIT, see [LICENSE](./LICENSE). Third-party notices are listed in [NOTICE](./NOTICE).
