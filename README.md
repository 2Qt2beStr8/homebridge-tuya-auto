# Tuya Auto for Homebridge

### 🇩🇪 [Deutsche Anleitung: hier klicken](https://github.com/2Qt2beStr8/homebridge-tuya-auto/blob/main/docs/README.de.md)

<br>

<p align="center">
  <img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/logo.png" alt="Tuya Auto logo" width="160">
</p>

<p align="center">
  <strong>Bring Tuya and Smart Life devices into Apple Home — with automatic device detection.</strong><br>
  Tuya Auto reads each device's schema and data points instead of relying on per-model configuration snippets.
</p>

<p align="center">
    <a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge"><img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/@2qt2bestr8/homebridge-tuya-auto.json&amp;style=for-the-badge&amp;logo=homebridge&amp;logoColor=white" alt="Certified by Homebridge"></a>
</p>

<p align="center">
    <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img src="https://img.shields.io/npm/v/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="npm"></a>
    <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img src="https://img.shields.io/npm/dt/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="npm downloads"></a>
    <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/2Qt2beStr8/homebridge-tuya-auto/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI"></a>
    <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto"><img src="https://img.shields.io/github/last-commit/2Qt2beStr8/homebridge-tuya-auto.svg?style=flat-square" alt="GitHub last commit"></a>
    <a href="https://www.npmjs.com/package/@2qt2bestr8/homebridge-tuya-auto"><img src="https://img.shields.io/node/v/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="node"></a>
    <a href="https://github.com/homebridge/homebridge"><img src="https://img.shields.io/badge/homebridge-1.8%20%7C%202.x-0E94D2?style=flat-square" alt="Homebridge 1.8 and 2.x"></a>
    <a href="https://github.com/2Qt2beStr8/homebridge-tuya-auto/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/@2qt2bestr8/homebridge-tuya-auto.svg?style=flat-square" alt="license"></a>
</p>

> [!IMPORTANT]
> You need a Tuya IoT Platform cloud project linked to the app account that owns your devices. Your Tuya developer login and your Smart Life/Tuya Smart app login are different credentials. Never share your Access Secret, app password or local keys.

> [!NOTE]
> **No cloud project?** Tuya Auto needs your own Tuya IoT cloud project. Some other Homebridge plugins offer a QR-code login with the Smart Life or Tuya Smart app instead, for example [homebridge-tuya-without-developer-account](https://www.npmjs.com/package/homebridge-tuya-without-developer-account) and [homebridge-tuya-ultimate](https://github.com/tharunpkarun/homebridge-tuya-ultimate). Those plugins are independent projects. They are not tested or endorsed by this project, and a QR login may offer fewer functions than a cloud project (for example, homebridge-tuya-ultimate documents that infrared remotes need its developer cloud mode). Use only one Tuya plugin at a time for the same account.
>
> See [Testing status](#testing-status) for what has been tested on real devices so far.

## Screenshots

<p>
  <img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/docs/images/en/energy.png" alt="Settings page: energy and cost of every outlet and of all outlets together" width="300">
  <img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/docs/images/home.jpg" alt="Home app (in German): a room with outlets, one showing 23 W" width="300">
</p>

## Why

Tuya and Smart Life devices do not appear in Apple Home by themselves, and many plugins need a matching configuration for every model. Tuya Auto is a dynamic platform plugin for [Homebridge](https://homebridge.io). It connects to a [Tuya IoT cloud project](https://iot.tuya.com) linked to your Smart Life or Tuya Smart account, discovers supported devices, and maps their capabilities to HomeKit services. You do not have to describe your devices yourself.

## At a glance

- **Automatic discovery:** device types and value scaling are inferred from Tuya data points and schema.
- **Live state updates:** Tuya MQTT messages are used when available. While they arrive, the cloud is polled only every ten minutes; otherwise every two minutes.
- **Dynamic device list:** added, removed and renamed devices are synchronised while Homebridge is running.
- **Optional local control:** supported outlets and switches can be read and switched directly over the LAN (Tuya protocols 3.3, 3.4 and 3.5).
- **Irrigation timers:** switches can be exposed as HomeKit irrigation valves, including pumps with a device-specific run-time setting.
- **Optional Matter:** outlets can be exposed through Matter to make power, voltage and current available to compatible Home apps.
- **Outlets that think along** (optional): get told when the washing machine has finished and what the run has cost, when the heated blanket was left on or the freezer has stopped, and let the plugin switch off the standby. See [Outlets that think along](#outlets-that-think-along).
- **Energy by day and month** (optional): see in the plugin settings which outlet uses most, and what it costs in a year.

## Coming soon

The ideas that stood here are part of this version. What comes next is not decided yet, and your wish can make the difference. The larger topics are in the [project roadmap](ROADMAP.md).

**What do you miss?** [Tell us your wish](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=feature-request.yml). The form takes a minute, and you are welcome to write in English or German. If your wish is [already there](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues?q=is%3Aissue+label%3Aenhancement), give it a 👍 so we can see what matters most.

## In 3 steps

| Step | What you do |
| :---: | --- |
| **1** | [Create a Tuya cloud project](#1-create-and-link-a-tuya-cloud-project) and link your app account. |
| **2** | [Install](#2-install-the-plugin) `@2qt2bestr8/homebridge-tuya-auto` in Homebridge. |
| **3** | [Enter](#3-enter-your-credentials) Access ID, Access Secret and your app login. Your devices appear in the Home app. |

## How it works

<p align="center">
  <img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/docs/how-it-works.svg" alt="Tuya Auto exchanges data with the Tuya cloud and passes devices to HomeKit. Optionally it also talks to devices in your network directly and exposes outlets through Matter." width="640">
</p>

Solid boxes and lines are always used. Dashed ones are optional features. Without a local connection, everything goes through the Tuya cloud.

## Contents

- [Requirements](#requirements)
- [Setup](#setup)
- [Supported device types](#supported-device-types)
- [Matter for outlets](#matter-for-outlets)
- [Local connection](#local-connection)
- [Energy by day and month](#energy-by-day-and-month)
- [Outlets that think along](#outlets-that-think-along)
- [Irrigation valves and pumps](#irrigation-valves-and-pumps)
- [Experimental device types](#experimental-device-types)
- [Good to know](#good-to-know)
- [Configuration](#configuration)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Testing status](#testing-status)
- [Project roadmap](ROADMAP.md)
- [Support the project](#support-the-project)
- [Disclaimer and license](#disclaimer-and-license)

## Requirements

| Component | Requirement |
| --- | --- |
| Node.js | 22, 24 or 26 |
| Homebridge | 1.8.x or 2.x |
| Tuya account | Smart Life or Tuya Smart app account |
| Tuya cloud | Smart Home project linked to that app account |

Create the cloud project in the data center where your app account is registered. The plugin's default endpoint is Central Europe (`https://openapi.tuyaeu.com`); select another endpoint in the settings if your project uses a different data center.

<a id="quick-start"></a>

## Setup

### 1. Create and link a Tuya cloud project

1. Sign in to the [Tuya IoT Platform](https://iot.tuya.com) with your developer account and create a **Smart Home** cloud project.
2. Select the correct data center.
3. Link your Smart Life or Tuya Smart app account in **Devices → Link App Account**.
4. Subscribe the project to **Authorization Token Management**, **Device Status Notification** and **IoT Core**. The IoT Core trial subscription may need periodic renewal.

### 2. Install the plugin

In Homebridge UI, open **Plugins**, search for `@2qt2bestr8/homebridge-tuya-auto`, and install it.

Or install from the command line:

```sh
npm install -g @2qt2bestr8/homebridge-tuya-auto
```

Pre-release versions are published under the `beta` tag. To try one, install `@2qt2bestr8/homebridge-tuya-auto@beta`.

### 3. Enter your credentials

Add the Tuya Auto platform in Homebridge settings and enter:

- **Access ID** and **Access Secret** from the cloud project.
- **Country code** for the app account (for example, `49` for Germany).
- **App account** email or phone number and its password.
- **App**: Smart Life (`smartlife`) or Tuya Smart (`tuyaSmart`).

Use the credentials of the mobile app account, not the Tuya developer account. The MD5 hash of the app password is also accepted. A separate [Child Bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges) is recommended.

If you are upgrading from the early unscoped test package `homebridge-tuya-auto`, uninstall that package and install `@2qt2bestr8/homebridge-tuya-auto`. Do not run both packages at the same time.

> [!WARNING]
> Use only one Tuya Homebridge plugin with the same cloud project and app account. Multiple clients can invalidate each other's cloud access token.

If the log reports **Live updates unavailable**, check the cloud API subscriptions. The plugin continues to work using its two-minute polling fallback.

<img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/docs/images/en/check.png" alt="Settings page: connection check and device diagnostics" width="300">

The settings page is in German if Homebridge is shown in German, and in English for every other language. The log and the diagnostic report are always in English.

## Supported device types

Devices are classified primarily from their Tuya schema and data-point codes. Unsupported devices are reported in the Homebridge log.

| Tuya device capability | HomeKit service | Notes | Real-device status |
| --- | --- | --- | --- |
| Outlets and plugs | Outlet | Power, voltage and current are exposed as Eve characteristics in HomeKit. Matter is an optional alternative for compatible Home apps. | Tested |
| Switches | Switch | Multi-gang devices create one service per switch gang. | Tested |
| Temperature and humidity sensors | Temperature / Humidity Sensor | Battery level or battery state is exposed when available. | Tested; reported readings checked against the sensors |
| Water valves and irrigators | Irrigation Valve | Tuya categories `sfkzq` and `ggq` are detected automatically. | Not tested on real valve hardware |
| Lights | Lightbulb | On/off, brightness, colour temperature and colour when present in the schema. | Not tested |
| Curtains and blinds | Window Covering | Position and/or open/close control, depending on the schema. | Not tested |
| Contact, motion, leak and smoke sensors | Matching HomeKit sensor | Detected from supported data-point codes. | Not tested |
| Pumps | Irrigation Valve | Simple on/off pumps classified as switches can be shown as timed valves with `shownAs: "valve"`. | One pump tested, see [Testing status](#testing-status) |
| Fans | Fan | Requires category `fs` or `fsd`, or `fan_speed_percent`; speed and optional swing. Experimental setting required. | Not tested |
| Thermostats and air conditioners | Thermostat | Target temperature and recognised heat/cool/auto modes. Experimental setting required. | Not tested |
| Humidifiers and dehumidifiers | Humidifier / Dehumidifier | Target humidity. Experimental setting required. | Not tested |
| Air purifiers | Air Purifier | On/off, speed and auto mode when present. Experimental setting required. | Not tested |
| Garage doors | Garage Door Opener | Requires Tuya category `ckmkzq` and a door contact data point. Experimental setting required. | Not tested |
| Air-quality sensors | Air Quality / CO₂ / CO Sensor | Requires `pm25_value`, `co2_value` or `co_value` and no power switch. Experimental setting required. | Not tested |

“Not tested” means the device mapping is implemented from Tuya schema/documentation but has not been verified on physical hardware. Compatibility depends on the data points exposed by the individual device.

## Matter for outlets

Matter can expose outlet power, voltage and current to compatible Matter controllers. The project currently documents support for displaying these energy-related values in Apple Home on iOS 27 and later.

**Requirements:** Homebridge 2 with Matter enabled for the bridge. A Child Bridge is recommended; pair its Matter code in the Home app.

- Enable `matter` to expose all eligible outlets, or add selected outlets with `shownThrough: "matter"`.
- Outlets move from HomeKit to Matter; they are not duplicated. Rooms and automations may need to be set up again.
- If Matter is unavailable, the plugin logs a warning and leaves outlets in HomeKit.
- Tuya may report measurements infrequently. Until a value is reported, it can remain unknown. When an outlet is off, power and current are reported as zero.
- The Tuya `add_ele` data point is an increment, not a lifetime total, so it is not exposed as total energy consumption.
- With a local connection, Matter outlets can also be switched over the LAN.

Matter support is optional. It has been tested on real outlets with Apple Home; other Matter controllers have not been tested. The plugin is not a certified Matter product.

## Local connection

<a id="local-connection-optional"></a>

The optional LAN connection lets the plugin read and switch supported outlets and switches directly, rather than relying only on the Tuya cloud. It supports Tuya protocols **3.3, 3.4 and 3.5**. This feature is new and has had limited testing. It has been tested on real outlets using protocol 3.3; protocols 3.4 and 3.5 have only been tested with simulated devices, so behaviour with other devices may vary.

You can enable `localConnection` for all outlets and switches, or configure a device individually:

- `localIp` plus no `localKey`: the plugin reads the key from Tuya Cloud. The IP must be an IPv4 address.
- `localKey` plus no `localIp`: the plugin discovers the device on the local network.
- Both values: use the supplied IP and key.
- Neither value: the device follows the `localConnection` setting.

With `localConnection` on, a pump or valve is searched for in the network too. Many of them do not announce themselves there. They then stay on the cloud, and the debug log says "not found in the network yet". That is normal.

A device without `localIp` is found by itself and followed when its IP address changes. A device with `localIp` always uses exactly that address and does not follow a change. Leave `localIp` empty unless the device cannot be found otherwise.

Reserve a fixed IP address for manually configured devices (DHCP reservation). Do not use the `ip` value returned by Tuya Cloud; it is not the device's LAN address.

<details>
<summary><strong>Network discovery and local command behaviour</strong></summary>

**Network discovery** listens for Tuya announcements on UDP ports 6666 and 6667. Homebridge and the device must be on the same local network; discovery does not cross VLANs. Docker deployments generally need host networking for this discovery method.

**Start without the Tuya cloud:** if Tuya does not answer when Homebridge starts, for example after a power cut, devices with a local connection start anyway. The same is true when the monthly quota is used up.

- It needs one successful start before, with a working local connection. The plugin then keeps the device list, the data-point numbers and the local keys that it read from Tuya.
- A device becomes active when it has answered itself, so the Home app never gets an old state. Until then, it cannot be operated in the Home app. The same is true for all devices without a local connection until Tuya answers. Nothing is removed.
- If the login takes longer than ten seconds, the local devices do not wait for it. When Tuya answers later, the plugin takes over what is new, without a restart.
- The data is in the file `tuya-auto-start.json` in the Homebridge storage folder. It is encrypted with your Access Secret and app password, so the file alone is of no use to others. Whoever can also read your Homebridge configuration can decrypt it. You can delete the file at any time, and it is removed when no local connection is set up any more.
- This is new and has only been tested with simulated devices.

**Local command behaviour:**

- Supported Boolean and numeric commands are tried locally first. Text values (for example operating modes and fan steps) use the cloud.
- Local confirmation requires the active connection and a fresh report of that same data point with the requested value; reports for other data points do not count. The plugin checks for up to four seconds. If confirmation does not arrive, the command is sent through Tuya Cloud. Colours are always read and changed through the cloud. Local discovery uses UDP announcements; if no announcement arrives, a manually configured IP avoids depending on discovery.
- After two consecutive unconfirmed local commands, switching for that device uses the cloud for ten minutes. Then the local connection gets a new try.
- A device that answers locally is shown as reachable, even if Tuya Cloud reports it as offline.
- Garage doors (experimental) are always switched through the cloud.
- If Tuya does not provide data-point IDs, the plugin falls back to the usual outlet IDs.
- The first connection to a device with protocol 3.4 or 3.5 can take a minute or two, because the plugin searches for the protocol. It then remembers it in the file `tuya-auto-protocols.json` in the Homebridge storage folder, so the search is not needed after a restart. The file holds device IDs and protocols, no keys. You can delete it at any time; the plugin then searches again.
- The local key is treated as a password and is never written to the log. A key that you enter is stored in Homebridge configuration, so protect that file. For manual retrieval, use the Tuya IoT Platform's **Cloud → API Explorer → Device Management → Query Device Details** and copy the device's `local_key`. The key is device-specific and can change after removing and re-adding the device in the app. Never post it in an issue or screenshot.

</details>

> [!WARNING]
> Many Tuya devices allow only one or a few simultaneous LAN clients. Do not connect another local integration to the same device at the same time (for example Home Assistant, ioBroker or another Tuya plugin). A competing connection can interrupt local control.

## Energy by day and month

Turn on **Count the energy of all outlets** under **Energy and cost**. From then on, the plugin counts every outlet that measures its power. No entry under **Single devices** is needed, and nothing changes in the Home app. The plugin settings show for every outlet, and for all together, under **Energy of the outlets**:

- how much it used today, this month and last month
- what that means for a year, as soon as one whole day has been counted, and on how many days this is based
- the cost, if you have entered your price

The outlet that uses most comes first. Outlets that used nothing or could not be reached are listed at the end. The values are written every 15 minutes and when Homebridge stops.

- The plugin adds up the power readings. This is not a calibrated meter, so do not use it for billing. Loads that the outlet reports as 0 W are not counted.
- The power is only known while Homebridge is running and the outlet can be reached. **"at least"** means that more than 5 % of the time is missing.
- **"about"** means that readings came from the cloud. The local connection is more exact.
- The yearly value is an estimate from the last 30 days. A heater in winter or an air conditioner in summer gives a wrong picture. While an outlet cannot be reached, for example because it is unplugged, it counts as using nothing. Time in which Homebridge was not running is left out.
- The sums are in the file `tuya-auto-energy.json` in the Homebridge storage folder: the last 62 days and 25 months, with device IDs and names, but no keys. Nothing is sent anywhere. To start again from zero, stop Homebridge, delete the file and start Homebridge again.
- This is new. The values of a day have been checked on real outlets; months and the estimate for a year have not been checked over a longer time yet.

## Outlets that think along

All of this is off by default. You turn it on for single outlets under **Single devices**. Without these settings the plugin adds no sensors and never switches an outlet on or off by itself.

The sensors are named after the outlet, with the important word first, for example "Finished Washer". Under **Single devices** you can choose English or German names; on the German settings page German is preselected and applies after saving. A name that you have given in the Home app stays.

### Appliance running and finished

<img src="https://raw.githubusercontent.com/2Qt2beStr8/homebridge-tuya-auto/main/docs/images/en/runs.png" alt="Settings page: start, duration, energy and cost of the last runs" width="300">

The plugin can tell from the power of an outlet whether the appliance behind it is running, for example a washing machine or a coffee machine. Add the outlet under **Single devices** and turn on **Tell when the appliance is running and when it has finished**. The Home app then gets two occupancy sensors, "running" and "finished". Turn on their notifications in the Home app, or use them in automations. This works for outlets in HomeKit and in Matter.

- **Running:** the power was above the limit for 10 seconds.
- **Finished:** the power was below the limit for 5 minutes, so short breaks do not count. The time can be changed. If the outlet itself is switched off, the appliance has finished at once. The "Finished" sensor stays on for 10 minutes or until the next start.
- **Limit:** the plugin learns it. It is a fifth of the highest power that was held for 10 seconds, at least 1 W and at most 10 W. During the very first run it can still be too low. If the appliance needs more than 10 W in standby, enter a limit.
- To make the plugin learn again, for example for another appliance at the same outlet, turn the setting off, restart, and turn it on again.
- Outlets often report very small loads as 0 W. Such an appliance cannot be watched, and the log says so.
- The local connection is recommended. Through the cloud, some outlets report their power only now and then.
- While the outlet is offline, nothing changes.

### Energy per run

After every run, the log tells how long the appliance ran and how much energy it used, for example `It ran for 1 h 52 min and used 0.84 kWh (0.29 EUR).` The plugin settings show the last five runs and the average under **Energy of the last runs**. For the cost, enter your price under **Energy and cost**. The Home app has no place for these values, so its notification only says that the appliance has finished.

- The plugin adds up the power readings of the outlet. This is not a calibrated meter, so do not use it for billing.
- **"about"** means that readings came from the cloud. Some outlets report there only now and then. The local connection is more exact.
- **"at least"** means that the power was not known for a part of the run, for example because Homebridge was off for more than three minutes.
- The time below the limit at the end does not count, breaks in between do. The very first run can be wrong, because the plugin is still learning the limit.
- The last 20 runs are kept in the file `tuya-auto-runs.json` in the Homebridge storage folder, with device IDs and names, but no keys. Nothing is sent anywhere. You can delete the file at any time.

### Switch off the standby

With **Switch off the standby after (minutes)**, the plugin switches the outlet off when its watched appliance has finished and this time is over. It needs the local connection: without a fresh reading the outlet stays on, so that a run that has just started is not cut off. A new run starts the time anew. For appliances with long breaks, choose a longer "finished" time first.

### Left on

With **Left on after (minutes)**, the sensor "Left on" reports an outlet or plain switch that has been on for too long, for example with an iron or a heated blanket. The time counts from switching on, also over a restart of Homebridge, and it does not matter how much power the appliance uses. If you choose **Tell me and switch it off**, the plugin repeats the command until the outlet confirms that it is off.

### Should always run

This is the opposite, for an appliance that should never stop, for example a freezer, an aquarium pump or a server. Enter its longest normal pause under **Should always run: longest pause (minutes)**. The Home app then gets the sensor "Stopped". Turn on its notifications. It reports when:

- the appliance has used no power for longer than this pause. The limit is a tenth of the highest power so far, at least 1 W and at most 10 W, or the value under **Running from (watts)**. For another appliance at the same outlet, let the plugin learn again as described above.
- the outlet is off or cannot be reached for ten minutes, for example because a fuse has blown. If the pause you entered is shorter, that time counts.

What you should know:

- A freezer pauses all the time. Start with 180 minutes and choose more if it is reported without a reason, for example in winter. For a pump or a server, 10 minutes are enough.
- With **When it was switched off: Switch it on again**, the plugin also switches the outlet on again after one minute. This helps after "Turn everything off", or when the outlet comes back switched off after a power cut. It is also done if the outlet is off when Homebridge starts.
- **To keep it off**, for example to defrost the freezer, switch it off once more within 10 minutes after the plugin has switched it on. It then stays off until somebody switches it on. An outlet that switches itself off because of too much power also stays off this way.
- With several sockets in one device, it counts as off when all of them are off. Then those are switched on again that were on last.
- The plugin never switches such an outlet off by itself. If "left on" or the standby is set for the same outlet, both are ignored, and the log says so.
- An outlet that does not measure its power is only checked for being on and reachable. The same is true if it reports a small load as 0 W.
- The local connection is recommended. Through the cloud, old readings can hide a stop or cause a false report. If the internet is down, only outlets with a local connection are checked.
- If Homebridge or your whole home has no power, nothing can be reported.

> [!CAUTION]
> Let the plugin only switch on what may start unattended: never an iron, a heater, a cooker or a tool.
>
> These functions are a convenience, not a safety device. They need a running Homebridge and a reachable outlet. Do not leave appliances unattended because of them.

The functions of this section are new. On real outlets, running and finished, "left on" with switching off, "stopped" after switching an outlet off and switching it on again have been checked. Switching off the standby, and "stopped" because of missing power or an unreachable outlet, have only been tested with simulated devices.

## Irrigation valves and pumps

A water valve is detected automatically for Tuya categories `sfkzq` and `ggq`. A simple on/off switch or pump classified as a switch can be presented as an irrigation valve by adding it to `devices` with `shownAs: "valve"`. An outlet/plug is not eligible for this override. Set `shownAs: "switch"` to keep a detected water valve as a regular switch.

The Home app then provides a duration and remaining-time display. The default duration is **10 minutes**. The plugin allows durations from **one minute**, capped at the lower of **60 minutes** or the device's reported maximum; the step size is one minute. For the tested pump, the available range is **1–30 minutes**. The Home app decides which durations its picker offers; it may list only longer steps (for example a minimum of five minutes). A duration of zero is treated as the 10-minute default, so the plugin does not intentionally start an unlimited run.

<details>
<summary><strong>How the automatic shutoff works</strong></summary>


1. When a valve is turned on from HomeKit, the plugin starts and persists an end time.
2. If the device exposes a usable countdown data point, the plugin also programs that countdown. Some pumps expose a run-time property called `Duration`; the plugin sets it before switching the pump on.
3. When the timer expires, the plugin sends an off command. A locally confirmed command counts as confirmation. If the command goes through Tuya Cloud, cloud acceptance alone is not treated as proof: the plugin waits eight seconds and reads the device status. Only an explicit Boolean `false` confirms that the device is off.
4. If the off state is not confirmed, the plugin waits 30 seconds between attempts 1–9. After attempt 10, it waits five minutes between further attempts until the device confirms off. Exception: if Tuya Cloud reports the device as offline and its last reported state was off, a failed command ends the order, because the device cannot be running. An unknown or on state is always retried.
5. The pending off order and timer are stored with the Homebridge accessory. On restart, the plugin resumes the timer or retries an overdue/unconfirmed shutdown.

A new turn-on starts a new run and invalidates outstanding off attempts from the previous run. This prevents a delayed retry from switching off a newer run.

</details>

**Important behaviour in the Tuya app:** switching the device off in Tuya ends the plugin's timer. Switching it on in Tuya does not start a HomeKit timer, so it can continue running without the plugin's timed shutoff. Use the Home app to start timed runs. If a device is renamed in the Tuya app, update its matching device entry in Homebridge; an ID-based entry continues to match after a rename.

> [!CAUTION]
> If a device has no built-in countdown and Homebridge is stopped or unavailable, the plugin cannot send its own timed off command while it is not running. The saved timer is resumed when Homebridge starts again. A device-side countdown is preferable where available.

**Device-specific run times:** if the device exposes a supported `Duration` property, the plugin writes the selected duration before switching it on. The pump's other settings, such as `Interval` and `AutoRun`, are not changed.

The valve replaces the device's switch service in HomeKit. Rooms and automations may need to be configured again. A water valve set to `shownAs: "switch"` remains a normal switch. The valve feature does not create daily schedules; use Home or Tuya app automations for schedules.

## Experimental device types

Enable `experimentalDevices` to try schema-based mappings for thermostats, humidifiers, fans, air purifiers, garage doors and air-quality sensors. They are disabled by default and have not been verified on physical devices.

<details>
<summary><strong>Detection rules and Home app features</strong></summary>

| Type | Detection | Home app features |
| --- | --- | --- |
| Thermostat / air conditioner | Writable `temp_set` plus an on/off point. | Target temperature; recognised heat/cool/auto modes. |
| Humidifier / dehumidifier | Writable `humidity_set` or `dehumidify_set_value` plus on/off. | Target humidity and on/off. |
| Fan | Supported writable fan speed plus on/off; optional swing points. | Speed and optional swing. |
| Air purifier | Tuya category `kj` plus on/off. | Speed and auto mode when available. |
| Garage door | Category `ckmkzq` plus a Boolean `doorcontact_state`. | Open/close with state from the contact. |
| Air quality | One or more of `pm25_value`, `co2_value`, `co_value`. | PM2.5, CO₂ and CO sensors. |

</details>

Experimental mappings apply only where the device would otherwise be an ordinary switch or unsupported device. Existing outlets, lights, covers, sensors and valves are not replaced by these mappings. A device replaced by an experimental accessory may need its rooms and automations set up again.

## Good to know

- Battery-powered sensors may report only when a value changes.
- Very small electrical loads can be reported as zero or fluctuate; the Smart Life app may show the same readings.
- Apple Home rounds temperatures to 0.5 °C.
- After a device is renamed in Tuya, Homebridge updates its name; the Home app may retain its own stored accessory name.
- A device that you add or remove in the Tuya app appears or disappears after up to ten minutes.
- Devices in a Tuya home that was created while Homebridge is running appear after a restart of Homebridge.

## Configuration

The Homebridge UI is the recommended way to configure the plugin. The platform name is `TuyaAuto`; the optional display name defaults to `Tuya Auto`.

The schema requires `name`, `accessId`, `accessKey`, `countryCode`, `username` and `password`. `endpoint`, `appSchema` and the feature switches have defaults shown below.

| Setting | Purpose | Default |
| --- | --- | --- |
| `name` | Platform display name in the Homebridge log. | `Tuya Auto` |
| `accessId` | Tuya cloud project Access ID (Client ID). | Required |
| `accessKey` | Tuya cloud project Access Secret (Client Secret). | Required |
| `endpoint` | Tuya data-center endpoint. | `https://openapi.tuyaeu.com` |
| `countryCode` | Country calling code of the app account. | Required; default `49` |
| `username` | Smart Life / Tuya Smart account email or phone. | Required |
| `password` | App account password or its MD5 hash. | Required |
| `appSchema` | `smartlife` or `tuyaSmart`. | `smartlife` |
| `matter` | Expose all eligible outlets through Matter. | `false` |
| `localConnection` | Try LAN connections for all outlets and switches (a pump or valve is searched for too). | `false` |
| `experimentalDevices` | Enable experimental fans, climate and air-device mappings. | `false` |
| `energyTotals` | Count the energy of all outlets that measure their power, see [Energy by day and month](#energy-by-day-and-month). | `false` |
| `energyPrice` | Optional price of one kWh, for example `0.35`. Not in cents. Used for the cost of the energy. | none |
| `currency` | Optional currency of this price. | `EUR` |
| `sensorLanguage` | Language of the sensor names of watched outlets: `en` (Finished Washer) or `de` (Fertig Waschmaschine). | `en` |
| `devices` | Per-device overrides and optional local settings. | No default is defined |
| `debug` | Include detected data points and measurement details in logs. | `false` |

### Per-device entries

A per-device entry can use either a device name or a device ID. An ID is more robust when the device is renamed in the Tuya app.

```json
{
  "platform": "TuyaAuto",
  "matter": false,
  "localConnection": false,
  "experimentalDevices": false,
  "devices": [
    {
      "name": "Irrigation pump",
      "shownThrough": "homekit",
      "shownAs": "valve"
    },
    {
      "id": "your-tuya-device-id",
      "shownThrough": "matter",
      "localIp": "192.168.1.50"
    }
  ]
}
```

Per-device properties:

| Property | Meaning |
| --- | --- |
| `id` | Optional Tuya device ID. When set, matching uses the ID instead of the name. |
| `name` | Device name exactly as shown in the Tuya app (case-insensitive). Not required when `id` is set. |
| `shownThrough` | `homekit` or `matter`. Matter is supported for outlets only. |
| `shownAs` | `switch` or `valve`. Use `valve` to give a plain on/off device an irrigation timer. |
| `appliance` | `true` adds two sensors, "Running" and "Finished", for the appliance behind an outlet that measures power. See [Outlets that think along](#outlets-that-think-along). |
| `applianceWatts` | Optional limit in watts. Without it, the plugin learns the limit. |
| `applianceMinutes` | Optional, default 5. The power has to stay below the limit for this long before the appliance has finished. |
| `standbyOffMinutes` | Optional. Switches the outlet off this long after the watched appliance has finished. Needs the local connection. |
| `maxOnMinutes` | Optional. After this time, an outlet or plain switch that is still on is reported by the sensor "Left on". |
| `maxOnAction` | `tell` (default) only reports it, `off` switches it off as well. |
| `alwaysOnMinutes` | Optional. For an appliance that should always run: the longest normal pause. The sensor "Stopped" reports a longer one, and an outlet that is off or cannot be reached. |
| `alwaysOnAction` | `tell` (default) only reports it, `on` also switches an outlet on again that was switched off. |
| `localIp` | Optional IPv4 address of the device on your LAN. |
| `localKey` | Optional 16-character local key. If omitted while `localIp` is set, the plugin tries to read it from Tuya Cloud. |

An entry's `shownThrough` overrides the global `matter` setting for that device. A device shown through Matter is not also exposed as a HomeKit accessory. If an outlet is renamed and the existing Matter entry no longer matches a device, the outlet remains exposed in Matter until that entry is updated. The Homebridge log asks you to adjust the Matter entry.

### Per-device diagnostic export

In the Homebridge plugin settings, open the section **Connection check and device diagnostics** at the top and use **Check connection and load devices**. The check uses the saved settings, so save your changes first. Select one device and choose **Download diagnostic JSON**. The report is shown in a box below the buttons, and **Copy report** puts it in the clipboard so that you can paste it into an issue. The file download is started as well, but some browsers block it, for example Safari on an iPhone. The report includes the device category, schema, data-point names and types, the Thing Model when Tuya provides it, and what the plugin makes of the device (the detected type, the functions it assigned and the data points it does not use). It deliberately omits device and account IDs, device names, live values, credentials, local keys, network addresses and sensitive data-point codes. The report is generated only when requested, downloaded locally and never uploaded automatically. Review the file before sharing it.

## Security

- Never publish your Access Secret, your app password or a local key, not even on screenshots.
- The credentials are stored in the `config.json` of Homebridge, so do not share your backups.
- Before you post a log or your configuration, also remove tokens, user and device IDs, IP addresses and coordinates.
- Do not rely on Apple Home alone for smoke and water alarms. The message depends on the internet, the Tuya cloud and Homebridge.

## Troubleshooting

| Log | What to do |
| --- | --- |
| Login fails (code 1106) | App account, country code, app type and password. Is the app account linked to the project (**Devices → Link App Account**)? If it is, unlink it there and link it again. |
| Login fails (code 1004 or 2406) | Data center, Access ID and Access Secret. With 2406 also: is the app account linked to the project? |
| Live updates unavailable | Tuya project subscriptions; polling continues as fallback. |
| Code 1013 | The clock of the computer that runs Homebridge is wrong. Check its date, time and time synchronization. The plugin tries again by itself. |
| Code 28841002 | The IoT Core trial has expired. Extend it in the Tuya IoT Platform under **Cloud → Cloud Services → IoT Core**. |
| Code 28841004 | The monthly number of requests of the Tuya project is used up. It starts again on the first day of the next month. Check whether other programs use the same project. |
| Code 28841105 | The project misses a service. Subscribe to the three services of [step 1](#1-create-and-link-a-tuya-cloud-project). |
| Tuya did not give the schema of this device | Usually a short error of the Tuya cloud. The device keeps its place in the Home app, and the plugin tries again by itself. |
| Local device not found | Same LAN/VLAN, UDP discovery ports, fixed IP or Docker host networking. |
| Local connection resets | Local key, IP address or another client already connected to the device. |
| Valve is not confirmed off | Device connectivity and its reported switch state. The plugin keeps retrying, unless the device is offline and was last reported off. |

**Still stuck?**

1. Enable **Debug logging** in the plugin settings and restart Homebridge.
2. Find the device's log entries and its detected data-point codes.
3. If a device is not recognised, open an [issue](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new/choose) and attach its diagnostic JSON (see [Per-device diagnostic export](#per-device-diagnostic-export)). If a device works, please tell us with the **Device works** form, so that its type can be marked as tested in the table above.

Before posting logs or configuration, remove local keys, Access Secret, passwords, tokens, user/device IDs, IP addresses and coordinates. Never publish credentials.

## Known limitations

- The very first start needs the Tuya cloud, also with a local connection: the plugin reads the device list, the schema and the local keys there. Later starts also work without it, but only for devices with a local connection.
- Tuya limits the requests of a cloud project. In December 2026 its product page listed 26,000 API calls per month for IoT Core. By calculation, the plugin needs about 5,000 to 6,000 per month for one Tuya home while live updates arrive, and about 22,000 while they do not. Every further home adds about 4,300 or 21,600, and every device that Tuya lists without values adds up to 4,300. Other programs that use the same project count too.
- Cloud measurements depend on when the device reports them. Some outlets report power, voltage and current only intermittently. Local connection can reduce this delay for supported devices.
- `add_ele` is an incremental energy value, not a lifetime total.
- The Apple Home app may not immediately refresh Matter measurements even when the plugin sends updates.
- Curtain position conventions vary by motor; Tuya's common convention is 0 = open.
- Device support depends on the actual schema. Non-standard data points may not be recognised.

## Testing status

| | Status |
| --- | --- |
| Automatic tests on Node.js 22, 24 and 26: install, lint, build and tests | Yes |
| Real outlets, also with a heated blanket, in HomeKit and through Matter | Yes |
| Real temperature and humidity sensors | Yes |
| Real irrigation pump with a Wi-Fi timer | Yes. It switched off after its five-minute run. When it was unplugged during a run, the plugin kept trying every 30 seconds until the pump reported off. Switching it off in the Smart Life app ended the timer in HomeKit |
| Local connection with protocol 3.3 | Yes, on real outlets: found without an IP address, connected again by itself after a power cut and with a new IP address, also on and off for Matter outlets |
| Local connection with protocols 3.4 and 3.5 | Only with simulated devices |
| Long run | Hours on a real setup with 14 devices, across several renewals of the access to Tuya, without an error in the log |
| Outlets that think along | On real outlets: running and finished, "left on" with switching off, switching on again, "stopped" after switching off, energy of a day. The rest only with simulated devices |
| Start without the Tuya cloud | Only with simulated devices |
| Lights, curtains and the other device types | Not yet on real devices |

These checks only confirm the tested setups. They are no guarantee for other models.

Does your device work? [Tell us what works](https://github.com/2Qt2beStr8/homebridge-tuya-auto/issues/new?template=device-works.yml).

## Support the project

The plugin is free and stays free. If you like it, you can [buy me a coffee with PayPal](https://www.paypal.me/2Qt2beStr8). It is voluntary, and it does not unlock anything.

## Disclaimer and license

- This is an independent community project. It is not affiliated with, authorized, maintained, sponsored or endorsed by Tuya Inc. (Tuya Smart Inc.), Apple Inc., the Connectivity Standards Alliance or the Homebridge project.
- Tuya and Smart Life are trademarks of their respective owners. Apple, HomeKit and Home are trademarks of Apple Inc. Matter is a trademark of the Connectivity Standards Alliance. Homebridge is a project of its respective community. All names are used only to describe compatibility. No logos or artwork of these companies are used.
- The optional Matter support is not certified by the Connectivity Standards Alliance. It relies on the Matter implementation of Homebridge.
- You need your own Tuya IoT Platform account. Its terms of use apply to your use of the Tuya cloud.
- The software is provided “as is”, without warranty of any kind, and you use it at your own risk. See the LICENSE for details.

**License:** [MIT](./LICENSE). Third-party notices: [NOTICE](./NOTICE). Release history: [CHANGELOG](./CHANGELOG.md).
