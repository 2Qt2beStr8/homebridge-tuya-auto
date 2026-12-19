# Changelog

All notable changes to this project are documented in this file.

## 0.1.0-beta.11

- The startup log is shorter: each device is listed with its name and type only. The detected data points are shown with `debug` enabled.

## 0.1.0-beta.10

- The Tuya counter `add_ele` is no longer exposed as total consumption. On real devices it reports small increments, not a lifetime total, so the Eve value was misleading. Watts, Volts and Amperes are unchanged.
- The debug log shows the raw `add_ele` value with its data point name.

## 0.1.0-beta.9

- With `debug` enabled, the log now shows power, voltage, current and the energy counter of outlets at startup and on every update.
- The home ID is no longer shown in the debug log.

## 0.1.0-beta.8

- Debug logging no longer shows user, home and device IDs in request paths. They are replaced by `***`.

## 0.1.0-beta.7

- Outlets now expose power (Watts), voltage (Volts) and current (Amperes) as Eve characteristics. They are visible in Eve and Controller for Home. The Apple Home app does not display them.
- New device types, detected automatically from the Tuya schema: lights (on/off, brightness, colour temperature, colour), curtains and blinds (position or open/close), door/window contact sensors, motion sensors, water leak sensors and smoke sensors.
- Lights and the new sensors have been built from the Tuya data point documentation and are not yet tested on real devices. Please report problems.
- Added a README with setup instructions.

## 0.1.0-beta.6

- Live updates through the Tuya MQTT message service: changes made in the Smart Life app or on the device now appear in HomeKit and in the Homebridge log within seconds. Polling every two minutes stays active as a fallback.
- If live updates are not available for your cloud project, a warning is logged and the plugin keeps polling.

## 0.1.0-beta.5

- Switch changes are now logged: "turned on/off (HomeKit)" for commands from HomeKit and "changed outside HomeKit" for changes made in the Smart Life app or on the device.
- A warning is logged when a command is sent to an offline device.

## 0.1.0-beta.4

- Log a startup summary with the number of active accessories.
- Sign in again and retry automatically when Tuya rejects the access token.

## 0.1.0-beta.3

- First release published through npm Trusted Publishing.

## 0.1.0-beta.1 - 0.1.0-beta.2

- Initial beta: outlets (with power, voltage, current), switches and temperature/humidity sensors with battery status, detected automatically from the Tuya device schema.
