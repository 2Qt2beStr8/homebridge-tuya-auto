# Changelog

All notable changes to this project are documented in this file.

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
