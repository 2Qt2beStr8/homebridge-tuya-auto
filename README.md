<p align="center">
  <img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/logo.png" alt="Tuya Auto logo" width="128" height="128">
</p>

<h1 align="center">homebridge-tuya-auto</h1>

<p align="center">
  <b>Tuya devices in Apple Home, without per-device overrides.</b><br>
  The plugin reads the device schema from the Tuya cloud and works out by itself what each device can do.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img alt="npm version" src="https://img.shields.io/npm/v/@2qt2bestr8/homebridge-tuya-auto?label=npm"></a>
  <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@2qt2bestr8/homebridge-tuya-auto"></a>
  <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/2Qt2beStr8/homebridge-tuya-auto/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node.js" src="https://img.shields.io/badge/node-22%20%7C%2024%20%7C%2026-blue">
  <img alt="Homebridge" src="https://img.shields.io/badge/homebridge-1.8%20%7C%202.x-blue">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-lightgrey"></a>
</p>

[Homebridge](https://homebridge.io) dynamic platform plugin for smart devices that work with the Tuya cloud, for example in the Smart Life or Tuya Smart app.

**Tested on real devices:** outlets, switches, temperature/humidity sensors and an irrigation pump with a Wi-Fi timer. Lights, curtains, alarm sensors, fans, thermostats and air conditioners, humidifiers and dehumidifiers, air purifiers, garage doors and air quality sensors are built from the Tuya documentation and have not been tested on real devices yet. Fans, thermostats and air conditioners, humidifiers and dehumidifiers, air purifiers, garage doors and air quality sensors are only shown when you turn on Experimental device types in the plugin settings. If something does not work, please [open an issue](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new/choose).

## Contents

- [Highlights](#highlights)
- [Quick start](#quick-start)
- [Supported devices](#supported-devices)
- [Optional features](#optional-features)
  - [Matter for outlets](#matter-for-outlets-optional-experimental)
  - [Local connection](#local-connection-optional)
  - [Irrigation valves and pumps](#irrigation-valves-and-pumps)
  - [Fans, climate and air devices](#fans-climate-and-air-devices-optional-experimental)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Disclaimer and license](#disclaimer)

## Highlights

- **Automatic detection.** Devices are recognised from their data points and schema, not from fixed lists. Value scaling (for example tenths of a degree) comes from the schema, so no overrides and no snippets are needed.
- **Live updates.** Changes arrive through the Tuya message service (MQTT). The plugin polls every two minutes as a fallback.
- **Devices come and go without a restart.** Added, removed and renamed devices are picked up while Homebridge runs.
- **Power values in Apple Home.** With the optional Matter setting, outlets show power, voltage and current in the Home app (iOS 27 and later).
- **Local connection.** Optional direct connection to a device in your network (protocols 3.3, 3.4 and 3.5) for fresh values every 5 seconds and for switching without the cloud.
- **Irrigation valves with a timer.** A pump or valve shows a duration and remaining time in the Home app.

## Quick start

**You need:** Node.js 22, 24 or 26, Homebridge 1.8 or 2.x, and a free account on the [Tuya IoT Platform](https://iot.tuya.com) with a cloud project of type Smart Home, linked to your Smart Life or Tuya Smart app account.

1. On the Tuya IoT Platform create a cloud project and choose the data center where your app account is located.
2. Link your app account to the project (Devices, Link App Account).
3. Subscribe the project to the APIs **Authorization Token Management**, **Device Status Notification** and **IoT Core**. The IoT Core trial subscription has to be renewed from time to time.
4. Install the plugin. In the Homebridge UI open Plugins, search for `@2qt2bestr8/homebridge-tuya-auto` and install it. On the command line use `npm install -g @2qt2bestr8/homebridge-tuya-auto`.
5. Enter Access ID, Access Secret, country code, app account, password and app type in the plugin settings.

Use your **app account**, not your Tuya IoT Platform developer login. Instead of the password you can also enter its MD5 hash. A separate [Child Bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges) is recommended.

If the log shows "Live updates unavailable", check the API subscriptions of your cloud project. The plugin keeps working with polling in that case.

> **Use only one Tuya plugin.** Two Homebridge plugins that sign in to the same Tuya cloud project and app account can invalidate each other's access token. Disable other Tuya plugins or use a separate cloud project.

<details>
<summary><b>Coming from an early test version?</b></summary>

Early test versions were published as `homebridge-tuya-auto` without the scope. If you used one of them:

1. Uninstall the old plugin and keep its configuration. The platform name `TuyaAuto` is unchanged.
2. Install the new package and restart Homebridge.
3. Accessories created by the old package are not taken over. They appear as new devices in the Home app, so rooms and automations have to be set up again. Remove leftover old accessories in the Homebridge UI settings with Remove Single Accessory.

</details>

<details>
<summary><b>How the detection works</b></summary>

- Devices are detected by their DP codes and schema, not by the Tuya category. For example `temp_current` and `va_temperature` are both recognised as a temperature sensor. A few types also use the category, because their data points alone are not enough: garage doors (`ckmkzq`), air purifiers (`kj`) and dehumidifiers (`cs`).
- Codes the plugin does not know yet are listed once in the log with `debug` enabled, so support for new devices can be added quickly.
- Devices that you add to or remove from your Tuya account are picked up without a restart. If Tuya returns an empty device list, existing accessories are kept.
- Devices that you rename in the Tuya app are renamed in Homebridge without a restart, for HomeKit accessories and for outlets shown through Matter. The plugin uses the Tuya name change message and the regular status update. Rooms and automations stay as they are.

</details>

## Supported devices

| Device type | HomeKit service | Notes | Status |
| --- | --- | --- | --- |
| Outlets and plugs | Outlet | Power, voltage and current are exposed as Eve characteristics. The Apple Home app does not show them. With the optional Matter settings they are exposed over Matter instead. | Tested |
| Switches | Switch | Multi-gang switches become one service per gang. | Tested |
| Temperature and humidity sensors | Temperature and humidity sensor | Battery level or state is exposed as a battery service. | Tested |
| Water valves, irrigators, pumps | Valve (irrigation) | With the timer of the Home app. Water valves are detected automatically. For a pump on a plain switch, choose the valve in the settings. Tested with a pump with a Wi-Fi timer. Water valves (Tuya categories `sfkzq` and `ggq`) have not been tested. | Tested |
| Lights | Lightbulb | On/off, brightness, colour temperature, colour. | Untested |
| Curtains and blinds | Window covering | Position control or open/close. | Untested |
| Door/window contact, motion, water leak, smoke sensors | Matching HomeKit sensor | | Untested |
| Fans | Fan | On/off, speed (percent or steps) and swing. Needs Experimental device types. | Untested |
| Thermostats, heaters, air conditioners | Thermostat | Target temperature, and the mode (heat, cool, auto) when the device offers it. Needs Experimental device types. | Untested |
| Humidifiers and dehumidifiers | Humidifier/Dehumidifier | On/off and target humidity. Needs Experimental device types. | Untested |
| Air purifiers | Air purifier | On/off, speed and auto mode. Needs Experimental device types. | Untested |
| Garage doors | Garage door opener | State from the door contact. Only recognised with a door contact. Needs Experimental device types. | Untested |
| Air quality sensors | Air quality, carbon dioxide and carbon monoxide sensor | PM2.5, CO2 and CO. Needs Experimental device types. | Untested |

Devices that are not supported yet are listed in the log with their type. Please open an issue and include the log lines of the device.

## Optional features

All optional features are off by default. Without them the plugin works only over HomeKit and the Tuya cloud.

### Matter for outlets (optional, experimental)

The HomeKit protocol has no energy values, so the Apple Home app cannot show them for HomeKit accessories. Matter has them. Outlets that are shown through Matter appear with power, voltage and current. The Apple Home app shows them with iOS 27 and later. Other Matter apps may differ.

You can switch all outlets with the setting `matter`, or choose single outlets under Single devices (`devices`). Each entry has the name of the device exactly as in the Tuya app (upper and lower case do not matter) and `shownThrough`, either `homekit` or `matter`. An entry overrides the general `matter` setting for that outlet, so you can try Matter with one outlet first.

```json
{
  "platform": "TuyaAuto",
  "matter": false,
  "devices": [
    { "name": "Ventilator", "shownThrough": "matter" },
    { "name": "Bewaesserungspumpe", "shownThrough": "homekit", "shownAs": "valve" }
  ]
}
```

**Requirements:** Homebridge 2 with Matter enabled for the bridge, and a Home app that supports energy values. Use a Child Bridge and pair its Matter code in the Home app.

**What to expect**

- Outlets appear as new accessories. Rooms and automations have to be set up again. The old HomeKit outlets are removed, so nothing appears twice. A device is shown through either HomeKit or Matter, not both.
- Only outlets are affected. Everything else stays in HomeKit.
- If Matter is not available, a warning is logged and outlets stay in HomeKit.
- If an entry matches no device, or Matter is chosen for a device that is not an outlet, the log shows a warning.
- Tuya reports power, voltage and current only from time to time. Values that Tuya has not reported yet are shown as unknown. While an outlet is switched off, power and current are shown as 0. With an active local connection (see below) nothing waits, because the outlet is asked for fresh values every few seconds.
- The energy counter is not exposed, because the Tuya `add_ele` value is an increment and not a total.
- With a local connection, outlets shown through Matter are also switched over the local network. If the device does not confirm within 4 seconds, the command goes through the Tuya cloud. The log says `(Matter, local)` for a local command.

**Renaming:** If you rename a device in the Tuya app, change its entry to the new name. An outlet that was shown through Matter stays in Matter after the rename, as long as an entry for Matter matches no device, so its rooms and automations are not lost. The log then asks you to update the entry. To move an outlet back to HomeKit, set its entry to `homekit`.

This feature is new and has had little testing. Please report problems in an issue. Remove the entry or turn the setting off to go back to HomeKit.

### Local connection (optional)

Many Tuya outlets report power, voltage and current to the cloud only now and then. With a local connection the plugin asks the device directly in your network for fresh values every 5 seconds, the same way the Smart Life app does when you open the Electric tab. The plugin also switches the device over the local connection. The local connection is set up per device.

**Set up**

**Without any entry:** turn on `localConnection` (settings section Local connection). The plugin then sets up the local connection of every outlet and switch by itself: key from the Tuya cloud, IP address from the search in the network. This is new and has had little testing.\n\n**Per device:** add `localIp` and `localKey` to the entry of the device under Single devices. The name has to match the device name in the Tuya app, or enter the device ID instead. `localIp` alone is enough: the plugin then reads the key from the Tuya cloud. `localKey` alone is enough too: the plugin then finds the device in the network by itself.

```json
{
  "platform": "TuyaAuto",
  "devices": [
    {
      "name": "LED Lampe",
      "shownThrough": "matter",
      "localIp": "192.168.1.50",
      "localKey": "0123456789abcdef"
    },
    {
      "name": "Heizdecke",
      "shownThrough": "homekit",
      "localKey": "fedcba9876543210"
    }
  ]
}
```

The log shows `local connection to <IP> established` when it works, and names the protocol if it is 3.4 or 3.5.

The local key is optional if the entry has `localIp`. Without `localKey`, the plugin then reads the key of the device from the Tuya cloud by itself and writes `local key read from the Tuya Cloud` to the log. The key is never written to the log. Without `localIp` and without `localKey`, there is no local connection. A key that you enter by hand has priority, also when it is wrong. In that case the local connection fails and the device stays on the cloud. A key with fewer than 16 characters gives a warning, and the device stays on the cloud. If the Tuya cloud returns no usable key, the log asks you to enter the key in the settings, and the device stays on the cloud. If the connection of a device with a key from the cloud keeps failing, the plugin reads the key again (at most every ten minutes) and builds the connection again if the key has changed, for example after you added the device to the app again.

**How it behaves**

- **Protocols.** 3.3, 3.4 and 3.5 are supported. The plugin finds out by itself which one a device speaks: a device that does not answer is tried with all three in turn. If the plugin cannot get an answer, for example because the local key is wrong, it logs a warning once and keeps using the cloud for that device.
- **Search time.** The plugin tries six ways one after another, with pauses of 5, 15, 30 and 60 seconds. A device that needs protocol 3.4 is found after about 20 seconds, one that needs protocol 3.5 after about two minutes. The log announces the search once with a line that says no local answer has arrived yet. The warning that nothing worked comes only after all six ways have failed, after about three minutes. Once a way works, the plugin keeps it. A device without current, power and voltage is tried with three ways, because the command to measure again does not apply.
- **Switching.** Switches, outlets, lights, valves and number values such as brightness are sent over the local connection, also for outlets shown through Matter. Text values such as modes and fan steps always go through the Tuya cloud. The plugin waits up to 4 seconds until the device reports the new value. If it does not, the same command goes through the Tuya cloud, so a command is not lost. After two unconfirmed local commands in a row, the plugin uses only the cloud for that device until Homebridge restarts. The log says `(HomeKit, local)` or `(Matter, local)` for a command that went over the local connection. Colour changes still go through the cloud.
- **Data point numbers.** The plugin asks Tuya for the numbers of the data points of each device with a local connection. This needs the cloud project to allow the request. If Tuya does not tell them, the log says so and the usual numbers of outlets are used (switch 1, current 18, power 19, voltage 20).

> **One client per device.** The plugin keeps one connection open to each device. Many Tuya devices accept only one or a few local connections at a time. Do not use another local client for the same outlet, for example Home Assistant, another Tuya plugin, the Tuya adapter of ioBroker, or the LAN mode of an app. If you use such a program, exclude the device there from local connections. In the Tuya adapter of ioBroker, set the state `noLocalConnection` of the device to `true`.

Give the device a fixed IP address in your router (DHCP reservation). If the IP address changes, the local connection fails until you update it.

<details>
<summary><b>How to get the local IP address</b></summary>

Open the device list of your router and look for the device. Use the address from your home network, for example `192.168.1.50`. Set a fixed address (DHCP reservation) for the device there. Do not use the field `ip` from the Tuya cloud answer. It is the public address of your internet connection, not the address of the device.

</details>

<details>
<summary><b>Automatic search for the IP address</b></summary>

`localIp` is optional when `localKey` is set. Without it, the plugin listens on the UDP ports 6666 and 6667 for the announcements that Tuya devices send in the local network, and takes the IP address from there. The log says `found in the network at <IP>` when it works. If the device is not found within a minute, the log warns.

- Homebridge has to be in the same network as the device. This does not work across VLANs or from a Docker container without host networking.
- Another program that listens on these ports on the same computer can prevent the search. The plugin shares the ports where the system allows it. If it cannot listen, the log names the port.
- The address is taken once at startup. If the address of a device changes later, restart Homebridge.

</details>

<details>
<summary><b>How to get the local key</b></summary>

You only need these steps if you want to enter the key by hand. With `localIp` and without `localKey`, the plugin reads the key from the Tuya cloud by itself.

The local key belongs to each device and has 16 characters. You get it from your Tuya cloud project. Use a browser on a computer, because the mobile view of the Tuya developer platform has no cloud tools.

1. Open the [Tuya developer platform](https://platform.tuya.com) and sign in with your developer account (not your Smart Life login). The data center has to be the one of your project. For Central Europe the address is `eu.platform.tuya.com`.
2. Open Cloud, then your project, then Devices, then All Devices. Copy the Device ID of the outlet. If the list is empty, link your app account first under Devices, Link App Account.
3. Open Cloud, then API Explorer. At the top check that the project and the data center are the ones you use.
4. In the left list choose Device Management, then Query Device Details. To read several devices at once, choose Query Device Details in Bulk and enter the Device IDs separated by commas.
5. Paste the Device ID and send the request. In the answer on the right find `local_key` and copy its 16 characters into `localKey`.

The key changes when you remove the outlet from the app and add it again. Then read it again. Every request in the API Explorer uses a request of your monthly allowance. If the answer contains no key, check that the IoT Core subscription of your project has not expired.

Treat the key like a password. It is stored in plain text in the Homebridge `config.json`, and it is a password field in the plugin settings. Do not post it in issues or screenshots.

</details>

<details>
<summary><b>If the local connection does not work</b></summary>

If nothing works, the log shows the reason of the last attempt, including how long after connecting the device ended the connection and how many bytes were sent and received.

- A reset by the device (`ECONNRESET`) usually means a wrong local key, a wrong IP address, or another program that already uses the local connection of the outlet.
- If the reset comes right after connecting and before anything was sent, the device does not accept the connection at all, for example because another client already uses it.
- The plugin tries again every 60 seconds.

</details>

### Irrigation valves and pumps

A device with a simple on/off switch can be shown as an irrigation valve. The Home app then offers a duration for the valve and shows the remaining time. When the time is over, the plugin switches the device off. This also works for a pump with a plug or a Wi-Fi timer that only has a switch.

- Water valves and irrigators (Tuya categories `sfkzq` and `ggq`) are shown as valves automatically. For any other device, add it under Single devices and choose Shown as: Irrigation valve with timer. Choose Switch to show a water valve as a plain switch.
- Under Single devices, set Shown through to HomeKit for these devices. Matter is for outlets only.
- The duration is kept for each valve. The default is 10 minutes, the longest is one hour. A duration of 0 counts as the default, so that a pump never runs without a limit. The plugin allows durations from one minute in steps of one minute. The Home app decides which durations it lists, and in our tests it offered durations from five minutes in steps of five minutes.
- If the device has its own countdown (for example `countdown_1` for `switch_1`, in seconds or minutes), the plugin sets it as well. The device then switches off by itself, even if Homebridge stops. Without a countdown the plugin relies on its own timer: if Homebridge stops while the valve is open, the device stays on until Homebridge runs again. After a restart the timer continues, or the device is switched off if the time is over.
- Some pumps have no countdown but a run time called `Duration` in the thing model of the device, for example a pump with a Wi-Fi timer (20 to 1800 seconds). The plugin writes the duration of the Home app to `Duration` before it switches the pump on. Such a pump runs at most 1800 seconds, so the longest duration in the Home app is 30 minutes. `Duration` is also the run time that the schedule in the Smart Life app uses, so a start from the Home app changes it for the schedule too. The `Interval` and `AutoRun` settings of the pump are not changed.
- If the Home app sends the same switch command several times in a row, the plugin carries it out once.
- If switching off fails because of a connection problem, the plugin tries again every 30 seconds, up to ten times, and logs an error if it did not work.
- A device that is switched off in the Tuya app ends the timer. A device that is switched on in the Tuya app runs without a timer of the plugin.
- The valve replaces the switch of that device in the Home app, so rooms and automations of the device have to be set up again.
- Schedules with several times a day are not part of the valve. Use automations in the Home app or the Tuya app for that.

### Fans, climate and air devices (optional, experimental)

These types are off by default. Turn on Experimental device types (`experimentalDevices`) in the plugin settings to use them. With it off, such a device stays as it was: a plain switch, or not shown at all. The log then names each device that would be recognised and points to the setting.

With the setting on, the types are detected from the data points of the device. They only apply to a device that would otherwise be shown as a plain switch or not at all. Outlets, lights, curtains, sensors and valves are not affected. On/off and number values go through the local connection first, if the device has one, and through the Tuya cloud otherwise. Text values such as modes and fan steps always go through the cloud.

| Type | How it is detected | What the Home app offers |
| --- | --- | --- |
| Thermostat, air conditioner | `temp_set` for the target temperature. Range and step come from the device. | Target temperature. If the device has a `mode` with values such as `hot`, `cold` or `auto`: heating, cooling and auto. Without `temp_current` the target temperature is shown as the current temperature. |
| Humidifier, dehumidifier | `humidity_set` or `dehumidify_set_value`. A device in the Tuya category `cs`, or one with `dehumidify_set_value`, is a dehumidifier. | On/off and target humidity. |
| Fan | Speed in percent (`fan_speed_percent` or a numeric `fan_speed`) or in steps (an enum such as `fan_speed`). | On/off, speed. Swing if the device has `switch_horizontal` or `switch_vertical`. |
| Air purifier | Tuya category `kj`. | On/off, speed and, if the device has a `mode` with the value `auto`, auto mode. |
| Garage door | Tuya category `ckmkzq` with a door contact (`doorcontact_state`). | Open and close. The contact is the state of the door. Without a contact sensor the device is not recognised and stays a plain switch, because the plugin could only guess the state. |
| Air quality | `pm25_value`, `co2_value`, `co_value`. | PM2.5 with an air quality level, CO2 and CO. The CO2 alert is at 1500 ppm and the CO alert at 50 ppm. |

- A device that was shown as a plain switch before and is now recognised as one of these types replaces the switch in the Home app, so rooms and automations of the device have to be set up again.
- Not supported: door locks, cameras, infrared remote controls and Tuya scenes.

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
| `matter` | Optional and experimental. Expose all outlets over Matter with power, voltage and current. Default `false` (off) |
| `experimentalDevices` | Optional and experimental. Show fans, thermostats and air conditioners, humidifiers and dehumidifiers, air purifiers, garage doors with a door contact and air quality sensors. Default `false` (off) |
| `localConnection` | Optional and new. Local connection for all outlets and switches without an entry per device. Default `false` (off) |
| `devices` | Optional. List of single devices with `name` (as in the Tuya app) and `shownThrough` (`homekit` or `matter`). Overrides `matter` for that outlet |
| `devices[].id` | Optional. Device ID from the Tuya app. An entry with an ID matches the device by ID and keeps working after a rename. `name` is then not needed |
| `devices[].shownAs` | Optional. `switch` or `valve`. `valve` shows a device with an on/off switch as an irrigation valve with timer. Water valves are valves without this setting |
| `devices[].localIp` | Optional. IP address of the device in your network, for the local connection. Without it the plugin looks for the device by itself (needs `localKey`) |
| `devices[].localKey` | Optional. Local key of the device (16 characters). Without it and with `localIp`, the plugin reads the key from the Tuya cloud. A key entered here has priority |
| `debug` | Show debug messages in the normal log, including detected data points and power, voltage and current of outlets |

Credentials are never written to the log.

## Troubleshooting

Turn on `Debug logging` in the plugin settings and restart Homebridge. The log then shows the detected data points of every device and the measured values of outlets. User, home and device IDs are masked.

When you [report an issue](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new/choose), remove sensitive data from logs and device lists first: local keys, user IDs, IP addresses, coordinates, tokens and passwords. Never post your Access Secret or password.

## Known limitations

**Tuya cloud**

- The Tuya cloud API has monthly request limits on free projects.
- Many Tuya outlets report power, voltage and current to the Tuya cloud only now and then, and much more often while the outlet is open in the Smart Life or Tuya Smart app (Electric tab). The plugin shows the values as soon as Tuya sends them. If a value stays at 0 W for a while after switching on, this is a limit of the outlet and the Tuya cloud, not of the plugin. Opening the outlet in the app makes the outlet report at once. Tuya support has confirmed that the API only returns data the device has already reported to the cloud, that there is no API that does the same as opening the device panel in the app, and that the reporting frequency is set by the device manufacturer. The plugin cannot change this over the cloud. The optional local connection avoids the delay for outlets with protocol 3.3, 3.4 or 3.5.
- Battery-powered sensors report only when their value changes.

**Measurements**

- Outlets that use a very small load (a few watts) may report 0 W from time to time, or jump between 0 and a small value, because the measurement of the outlet is not exact at that level. The Smart Life app shows the same.
- The Tuya counter `add_ele` reports small increments instead of a lifetime total, so the plugin does not expose it as total consumption.

**Apple Home**

- The Apple Home app may show power values of Matter outlets only after you switch to another view or leave and open the app again, even though the plugin sends new values every few seconds. This is how the Home app handles these values and cannot be changed by the plugin.
- The Apple Home app rounds temperatures to 0.5 degrees Celsius.
- When you rename a device in the Tuya app, Homebridge shows the new name, but the Apple Home app keeps the name it has stored. Rename the accessory in the Home app once.

**Devices and settings**

- Curtain position uses the Tuya convention that 0 means open. Some motors are reversed.
- Single devices are found by their name. If you rename a device in the Tuya app, change its entry too, including `localIp` and `localKey`. Spaces count: `Backup NAS` and `BackupNAS` are different names.
- Local switching is new and has been checked against simulated devices only. If a device does not confirm a local command, the plugin falls back to the cloud, so a command is not lost, but it can take a few seconds longer.
- Fans, thermostats, air conditioners, humidifiers, air purifiers, garage doors and air quality sensors are experimental. They are built from the Tuya documentation and have not been tested on real devices. Some devices use data points that differ from the standard ones and may not be recognised.

## Disclaimer

- This is an independent community project. It is not affiliated with, authorized, maintained, sponsored or endorsed by Tuya Inc. (Tuya Smart Inc.), Apple Inc., the Connectivity Standards Alliance or the Homebridge project.
- Tuya and Smart Life are trademarks of their respective owners. Apple, HomeKit and Home are trademarks of Apple Inc. Matter is a trademark of the Connectivity Standards Alliance. Homebridge is a project of its respective community. All names are used only to describe compatibility. No logos or artwork of these companies are used.
- The optional Matter support is experimental. This plugin is not a certified Matter product and has not been tested or certified by the Connectivity Standards Alliance. It relies on the Matter implementation of Homebridge.
- You need your own Tuya IoT Platform account. Its terms of use apply to your use of the Tuya cloud.
- The software is provided "as is", without warranty of any kind, and you use it at your own risk. See the LICENSE for details.

## License

MIT, see [LICENSE](./LICENSE). Third-party notices are listed in [NOTICE](./NOTICE). Changes are listed in the [CHANGELOG](./CHANGELOG.md).
