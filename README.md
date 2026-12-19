# Homebridge Tuya Auto

A Homebridge plugin for Tuya and Smart Life devices. It reads the device schema from the Tuya Cloud and sets up HomeKit accessories automatically. You do not need to configure individual devices or data points.

> This plugin is in beta. Outlets, switches and temperature/humidity sensors are tested on real devices. Lights, curtains and the alarm sensors are built from the Tuya documentation and are not yet tested. Please report problems in the [issue tracker](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues).

## Supported devices

| Device type | HomeKit service | Notes |
| --- | --- | --- |
| Outlets and plugs | Outlet | Power, voltage and current are exposed as Eve characteristics. The Apple Home app does not show them. |
| Switches | Switch | Multi-gang switches become one service per gang. |
| Lights | Lightbulb | On/off, brightness, colour temperature, colour. Untested. |
| Curtains and blinds | Window covering | Position control or open/close. Untested. |
| Temperature and humidity sensors | Temperature and humidity sensor | Battery level or state is exposed as a battery service. |
| Door/window contact, motion, water leak, smoke sensors | Matching HomeKit sensor | Untested. |

Devices that are not supported yet are listed in the log with their detected capabilities. Please open an issue and include the log line.

## Requirements

- Homebridge 1.8 or newer (Homebridge 2 is supported)
- Node.js 22, 24 or 26
- A Tuya cloud project and a Tuya Smart or Smart Life app account

## Setup

1. Create a cloud project on the [Tuya IoT Platform](https://iot.tuya.com) and choose the data center that matches your app account region.
2. In the project, subscribe to the API services **Authorization Token Management**, **Device Status Notification**, **IoT Core** and **Smart Home Basic Service**. Live updates also need the **Message Service**.
3. Link your Smart Life or Tuya Smart app account to the project (Devices, Link Tuya App Account).
4. Install the plugin in Homebridge and enter the Access ID, Access Secret, app account, password and data center in the plugin settings.

A separate [Child Bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges) is recommended.

## Configuration

| Option | Description |
| --- | --- |
| `accessId` | Access ID (Client ID) of the cloud project |
| `accessKey` | Access Secret (Client Secret) of the cloud project |
| `endpoint` | Data center, for example `https://openapi.tuyaeu.com` (default) |
| `countryCode` | Country calling code of your app account, default `49` |
| `username` | App account (email or phone number) |
| `password` | App account password |
| `appSchema` | `smartlife` (default) or `tuyaSmart` |
| `debug` | Show debug messages in the normal log, including power, voltage and current of outlets |

Credentials are never written to the log.

## Live updates

The plugin connects to the Tuya message service (MQTT) so that changes made in the Smart Life app show up in HomeKit within seconds. It also polls every two minutes as a fallback. If the message service is not available for your project, the log shows a warning and the plugin keeps polling.

## Using only one Tuya plugin

Two Homebridge plugins that sign in to the same Tuya cloud project and app account can invalidate each other's access token. Disable other Tuya plugins or use a separate cloud project.

## Known limitations

- The Tuya cloud API has monthly request limits on free projects.
- Battery-powered sensors report only when their value changes.
- The Apple Home app rounds temperatures to 0.5 degrees Celsius.
- Curtain position uses the Tuya convention that 0 means open. Some motors are reversed.
- The Tuya counter `add_ele` reports small increments instead of a lifetime total, so the plugin does not expose it as total consumption.

## License

MIT
