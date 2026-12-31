# Changelog

All notable changes to this project are documented in this file.

## Unreleased

## 1.6.1

This release collects the changes of 1.6.1-beta.1 and beta.2.

- Settings page: the single devices are a numbered list of their own. Every entry shows its device and opens on its own, and an empty entry is marked and can be deleted.
- Security: redirects from the Tuya Cloud are no longer followed.

## 1.6.1-beta.2

- Settings page: the explanations behind "?" can be read in the dark theme. A part of a device entry is only opened if it is in use. The empty field for the IP address no longer shows an example address, which looked like a value.

## 1.6.1-beta.1

- Settings page: the single devices are a list of their own. Every entry has the number that the log names, shows its device and what is set for it, and opens on its own. The fields are sorted into parts, the explanations open with "?", and an empty entry is marked and can be deleted.
- Security: redirects from the Tuya Cloud are no longer followed. Following one could have sent the access token, the signature and the login data to another server.

## 1.6.0

This release collects the changes of 1.5.1-beta.1 and 1.6.0-beta.1 to beta.4. They are listed in detail below.

- Outlets that think along (optional, off by default): the plugin tells when the appliance behind an outlet is running and when it has finished, and what the run has cost. It can report an outlet that was left on or an appliance that has stopped, switch off the standby and switch an outlet on again. All of this needs no extra hardware; the measuring functions need an outlet that measures its power.
- Energy of the outlets (optional): today, this month and last month, and what it means for a year.
- Devices with a local connection start without the Tuya Cloud. The very first start still needs it.
- The plugin remembers the protocol of a local device, so it connects sooner after a restart.
- The settings page is in German if Homebridge is shown in German, and in English otherwise. German is preselected there for the names of the sensors.
- Fix: a curtain that only knows open and close keeps its position after a restart.
- Fix: a change that arrived while Matter was registering an outlet after the start is no longer lost.
- Certified by Homebridge, a new logo, screenshots in the documentation and a donate link.
- Checked on real outlets: running and finished, left on with switching off, stopped after switching off, switching on again and the energy of a day. Standby switch-off, stopped because of missing power or no connection, start without the cloud, protocols 3.4 and 3.5, lights and curtains have only been tested with simulated devices.

## 1.6.0-beta.4

Beta. Please test it before it becomes 1.6.0. The stable version stays 1.5.0 until then.

- On the German settings page, German is preselected for the names of the sensors. It applies after saving. A name given in the Home app stays.
- The README shows screenshots of the settings page and the Home app.

## 1.6.0-beta.3

Beta. Please test it before it becomes 1.6.0. The stable version stays 1.5.0 until then.

- The settings page is in German if Homebridge is shown in German, and in English otherwise: the form, the energy lists and the messages. The log and the diagnostic report stay English.

## 1.6.0-beta.2

Beta. Please test it before it becomes 1.6.0. The stable version stays 1.5.0 until then.

- The names of the sensors start with the important word, for example "Finished Washer" instead of "Washer finished". The Home app cuts off long names at the end. The names are also available in German. A name that you have given in the Home app stays.
- Energy of the outlets: outlets that used nothing or could not be reached share one line each, so the list stays short.
- The log and the settings page tell if the price per kWh looks as if it was entered in cents.
- Documentation: the test status of the new functions of 1.6.0-beta.1 says what has been checked on real outlets.
- Fix: after a failed attempt to switch an outlet on again, switching it on by hand is no longer taken for the plugin. Before, switching it off within 10 minutes then kept it off.
- Energy of the outlets: the estimate for a year says on how many days it is based.

## 1.6.0-beta.1

Beta. Please test it before it becomes 1.6.0. The stable version stays 1.5.0 until then. It includes the changes of 1.5.1-beta.1.

- New: the plugin tells when the appliance behind an outlet is running and when it has finished. Turn it on for an outlet under Single devices. The Home app gets two sensors for notifications and automations. The limit between standby and running is learned, breaks do not count, and it works for outlets in HomeKit and in Matter. It needs an outlet that measures its power.
- New: after every run of a watched appliance, the log tells its duration and energy. The settings page shows the last runs and the average. With your price per kWh, both also tell the cost.
- New: the plugin can switch an outlet off when its watched appliance has finished and only uses standby power. This needs the local connection, so that a run that has just started is not cut off.
- New: the plugin can report an outlet or plain switch that was left on for too long and, if you want, switch it off. It repeats the command until the outlet confirms it.
- New: the plugin can report when an appliance that should always run has stopped, for example a freezer. It notices when it uses no power for longer than its usual pause, and when the outlet is off or cannot be reached. Such an outlet is never switched off by the plugin. If you want, it is switched on again when somebody has switched it off, for example with "Turn everything off". Switched off a second time within 10 minutes, it stays off.
- New: the plugin can count the energy of all outlets that measure their power. The settings page shows today, this month and last month, and what it means for a year. The outlet that uses most comes first.
- All of these are off by default. No sensor is added and no run is measured until you turn it on for an outlet. So far they have only been tested with simulated devices.
- New: devices with a local connection start without the Tuya Cloud, for example after a power cut, during an outage or when the monthly quota is used up. The very first start still needs it. A device becomes active when it has answered itself, and nothing is removed meanwhile. When Tuya answers again, the plugin goes on as usual without a restart.
- For this, the plugin keeps the device list and the local keys in the file `tuya-auto-start.json`. It is encrypted with your Access Secret and app password. Without a local connection nothing is kept.
- After such a start, a valve whose time ran out meanwhile is switched off at once through the local connection.
- Fix: a change that arrived just while Matter was registering an outlet after the start is no longer lost.
- Local connection: the plugin remembers which protocol a device speaks. After a restart it is tried first, so devices with protocol 3.4 and 3.5 are connected within seconds instead of after 35 to 75 seconds. If the protocol no longer works, for example after a firmware update, the plugin searches again.
- A device that was only busy for a moment gets a second try with its known protocol before the search starts.
- The protocols are kept in the file `tuya-auto-protocols.json` in the Homebridge storage folder. It holds device IDs and protocols, no keys.
- Tested with real network connections to simulated devices. Protocols 3.4 and 3.5 have not been tested on real hardware.
- If the Tuya Cloud lists no devices at the start, the log says what to check, as the settings page does.
- The diagnostic report of a device says when Tuya did not give its schema, and why. Before, such a report just looked empty.
- Documentation: a section "Coming soon" with a link to the form for wishes.

## 1.5.1-beta.1

Beta. Please test it before it becomes 1.5.1. The stable version stays 1.5.0 until then.

- Fix: a curtain that only knows open and close keeps its position after a restart of Homebridge. Before, it was always shown as open. It also follows when it is opened or closed in the Tuya app. This has only been tested with simulated devices.
- Local connection: a device with protocol 3.5 is connected sooner after a start, because the search no longer tries the same handshake twice. In a test with a simulated device it took about 75 seconds instead of about 140.
## 1.5.0

This release collects the changes of 1.5.0-beta.1 to beta.10. They are listed in detail below.

- Far fewer requests to the Tuya Cloud: while live updates arrive, the plugin reads the status of all devices every 10 minutes instead of every 2. By calculation that is about 5,000 to 6,000 requests per month for one Tuya home instead of about 22,000.
- Settings page: a connection check with the same help as in the log, and a diagnostic report that says what the plugin detected and can be copied, also on an iPhone.
- Irrigation valve: turning it off right after turning it on is no longer lost. The log says when a timer ends because the device was turned off outside HomeKit.
- Local connection: colours are read from the cloud, a new local key is noticed while Homebridge is running, a device that never sends a value is no longer taken for connected, messages of protocol 3.4 are checked with their signature, and after two unconfirmed commands the cloud takes over for ten minutes.
- Reachability: a device that answers in the local network is shown as reachable. When that connection ends, the word of the Tuya Cloud counts at once.
- Live updates: the old connection is kept until the access to Tuya has been renewed, and a live message is no longer overwritten by an older answer.
- Devices that report in Fahrenheit are shown correctly.
- After a power cut with a wrong clock (code 1013), the plugin tries to log in again after 30 seconds instead of 15 minutes.
- A deleted home in the Tuya app no longer stops the status updates of the other homes.
- The log explains more error codes and no longer repeats the same failure every few minutes.
- Documentation: German guide, more error codes, current test status. Matter for outlets is no longer called experimental. It stays optional and is not certified.
- Lights, curtains, alarm sensors, Fahrenheit devices, the experimental device types and the protocols 3.4 and 3.5 have not been tested on real hardware.

## 1.5.0-beta.10

Beta. Please test it before it becomes 1.5.0. The stable version stays 1.4.x until then.

- Fix: a live message that arrives while the plugin reads the status of all devices is no longer overwritten by the older answer. Before, a switch could show the wrong state until the next status update, which can take 10 minutes since 1.5.0-beta.8.
- Fix: when a local connection ends, the plugin at once goes by what the Tuya Cloud says about the device. Before, a device that is offline could be shown as reachable for up to 10 minutes. After a reconnect the device is reachable again with its first report.
- Fix: if a home is deleted in the Tuya app, the status updates of the other homes continue. Before, all of them failed until Homebridge was restarted.
- Fix: a command from the Home app over the local connection was also logged as "changed outside HomeKit".
- Fix: a curtain that only knows open and close shows its new position at once. A garage door (experimental) that does not arrive is no longer shown as moving for up to 10 minutes.
- Fix: if a pump or valve is removed from the Tuya account while the plugin is trying to turn it off, the attempts end.
- The log no longer repeats the same failure every 2 or 5 minutes, for example without internet or with a used-up quota, and it no longer contains the ID of a Tuya home.
- Documentation: the README explains the same error codes as the German guide, and says that a new device can take up to 10 minutes to appear.
## 1.5.0-beta.9

Beta. Please test it before it becomes 1.5.0. The stable version stays 1.4.x until then.

- Live updates: the access to Tuya is renewed about every 2 hours. The old connection is now kept until the new access has arrived. Before, it was closed first, so a failed renewal meant at least 5 minutes without live updates.
- If the clock of the Homebridge computer is wrong (code 1013), for example after a power cut, the plugin tries to log in again after 30 seconds instead of 15 minutes, then more and more slowly up to 10 minutes. The log and the settings page say what is wrong.
- Local connection, protocol 3.4: every message of the device is checked with its signature, as with protocol 3.5. A wrong local key is noticed at once. This has only been tested with simulated devices.
- A failed token renewal can no longer lead to two logins at the same time.
- The settings page no longer accepts an impossible IP address such as 999.999.999.999.

## 1.5.0-beta.8

Beta. Please test it before it becomes 1.5.0. The stable version stays 1.4.x until then.

- Far fewer requests to the Tuya Cloud: while live updates arrive, the plugin reads the status of all devices every 10 minutes instead of every 2. By calculation that is about 5,000 to 6,000 requests per month for one Tuya home instead of about 22,000. If the connection drops or a message cannot be understood, it reads the status within 2 minutes, as before. Every new connection to Tuya, about every 2 hours, has to deliver a message before it counts.
- Fix: devices that report in Fahrenheit are shown correctly. Before, 72 °F appeared as 72 °C. This also applies to thermostats (experimental).
- Fix: the colour of a lamp with a local connection is read from the cloud. The local value has another encoding and could not be used.
- Fix: a device that only confirms the receipt of local queries but never sends a value is no longer taken for connected. The plugin tries the other protocols and then uses the cloud.
- Fix: if a device gets a new local key while Homebridge is running, the plugin now really reads it again. The check existed but practically never ran.
- Fix: if Tuya does not give the schema of one device, only the Matter accessory of that device is kept. Before, outlets that had been removed from Tuya stayed in Matter too.
- Fix: an empty device list from Tuya no longer cancels the next try to read a missing schema.
- The log reports a missing schema once per device, with the reason that Tuya gave. Before, it repeated the warning at every try.
- Code 28841004 (the monthly number of requests is used up) is explained in the log and on the settings page.
- These changes are covered by automatic tests. Fahrenheit devices, lamps and devices that only confirm the receipt have not been tested on real hardware.
- Documentation: Matter for outlets is no longer called experimental. It has been tested on real outlets with Apple Home. It stays optional and is not certified.
- Documentation: following a change of the IP address while Homebridge is running has now been tested on a real outlet.
- Documentation: there is a German guide, linked at the top of the README.

## 1.5.0-beta.7

Beta. Please test it before it becomes 1.5.0. The stable version stays 1.4.x until then.

- Fix: If Tuya does not give the schema of a device when Homebridge starts, for example because of a short error, the device is no longer taken for an unsupported one. Before, an outlet shown through Matter was removed from Matter in that case, and a HomeKit device did not react until the next restart. Now it stays, and the plugin reads the schema again after 2 minutes, then after longer and longer waits. This fix is also in 1.4.1.
- Fix: turning an irrigation valve off right after turning it on, before the first command had finished, was lost. The valve then ran until its timer ended. Now it is switched off as soon as the first command is done.
- Fix: a device that answers in the local network is shown as reachable, also if the Tuya Cloud reports it as offline.
- Fix: after two local commands in a row that the device did not confirm, the cloud really takes over, for ten minutes. Before, every report of the device reset the count, so each command waited 4 seconds.
- Fix: a device that cannot be reached at the start (for example without power) is no longer tried with other protocols, so its local connection is back sooner. The log says that it cannot be reached.
- Fix: a second change of the IP address within 30 seconds is no longer missed.
- Garage doors (experimental) are only switched through the cloud. A local command that arrives but is not confirmed could have been sent a second time and reversed the door.
- Documentation: the README and the settings page say correctly when a device without its own IP address and key uses the local connection, and that the plugin needs the Tuya Cloud when it starts. The testing status is up to date.

## 1.5.0-beta.6

Beta. Please test it before it becomes 1.5.0. Version 1.4.0 stays the stable version until then.

- Documentation only, no change in behavior. The README and the settings page now say that a pump or valve is searched for in the network too when the local connection is on for all devices, and that many of them do not answer and stay on the cloud. They also say that a device without an IP address in the settings follows a change of its IP address, and a device with one does not.

## 1.5.0-beta.5

Beta. Please test it before it becomes 1.5.0. Version 1.4.0 stays the stable version until then.

- Irrigation valve: if the device is turned off outside HomeKit (for example in the Smart Life app) while the timer runs, and the Tuya Cloud confirms it, the log now says "the valve timer ends because the device was turned off outside HomeKit". The behavior is unchanged: the timer ended before, but without a word in the log.

## 1.5.0-beta.4

Beta. Please test it before it becomes 1.5.0. Version 1.4.0 stays the stable version until then.

- Settings page: the connection check and the device diagnostics are in a section that is closed at first, so the plugin settings are the first thing to see. The section says that the check uses the saved settings, so changes must be saved before they are checked.

## 1.5.0-beta.3

Beta. Please test it before it becomes 1.5.0. Version 1.4.0 stays the stable version until then.

- Settings page: the diagnostic report is now shown in a box on the page, with a "Copy report" button. The file download is still started, but browsers can block it without a sign (Safari on an iPhone does), and the old message "downloaded" was then wrong. The message no longer claims a download.

## 1.5.0-beta.2

Beta. Please test it before it becomes 1.5.0. Version 1.4.0 stays the stable version until then.

- Settings page: the messages under the buttons use the normal text color. The gray of the first beta was hardly readable in the dark theme. Errors are bold and start with "Error".

## 1.5.0-beta.1

Beta. Please test it before it becomes 1.5.0. Version 1.4.0 stays the stable version until then.

- Settings page: the button "Load Tuya devices" is now "Check connection and load devices". If the login or the device list fails, the page shows the same help as the log (for example for code 1106, an expired subscription or a missing API authorization) and says when no devices are listed. Errors start with the word "Error", so they do not rely on color.
- The diagnostic export of a device now also says what the plugin detected: the device type, the functions it assigned and the data points it does not use. A report for a device that is not detected correctly no longer needs the debug log. Codes that look sensitive are left out as before.
- Internal: the three readers of the Tuya thing model share one function, the choice of services in the experimental device types is a table instead of nested conditions, and the readers of the thing model have their own tests. No change in behavior.

## 1.4.1

- Fix: If Tuya does not give the schema of a device when Homebridge starts, for example because of a short error, the device is no longer taken for an unsupported one. Before, an outlet shown through Matter was removed from Matter in that case, and a HomeKit device did not react until the next restart. Now it stays, and the plugin reads the schema again after 2 minutes, then after longer and longer waits.
- Documentation: the README and the settings page say correctly when a device without its own IP address and key uses the local connection, and that the plugin needs the Tuya Cloud when it starts.

## 1.4.0

This release collects the changes of 1.4.0-beta.1 to beta.7. They are listed in detail below.

- Single devices: an entry can use the device ID instead of the name, so it keeps working after a rename in the Tuya app.
- New setting "Local connection for all outlets and switches" (off by default). The plugin reads the local keys from the Tuya Cloud and finds the devices in the network by itself. A device that gets a new IP address is followed automatically.
- Irrigation valve: a valve counts as off only after the device has confirmed it. A failed or unconfirmed turn-off is repeated. An unplugged pump that was last reported off ends the order. Covered by tests and checked on a real pump, including a pump that was unplugged during a run.
- Tuya Cloud responses are validated before they are used. Cloud errors for an expired subscription or a missing API authorization now come with a hint for what to do.
- Devices of an unsupported type are explained in the log, and there are issue forms for devices that are not detected correctly and for devices that work.
- Debug log: quieter Matter lines, and a rate-limited note about live messages that are not used.
- README: new layout with a three-step overview, a diagram and collapsible details. Corrected test status and a note for users without a Tuya cloud project.
- Internal: the valve logic moved to its own file, many new tests for the accessories, and an unused function was removed.

## 1.4.0-beta.7

Beta. Please test it before it becomes 1.4.0.

- Irrigation valve: when a device reports "off" while a switch-off order is still open (for example a pump that was unplugged during a run and is plugged in again), the log now says that the order stays open until the device status confirms it. Before, it said "turned off (changed outside HomeKit)". The behaviour of the shutdown is unchanged.
- Debug log: "Live updates: ignored a message." is replaced by one line per minute with the number of unused messages and the kind of the last one (protocol and field names, never values). This helps to find out which live messages a device sends that the plugin does not use yet.
- Covered by new tests.

## 1.4.0-beta.6

Beta. Please test it before it becomes 1.4.0.

- README: clearer layout with a three-step overview, a diagram of how the plugin connects, and collapsible detail sections.
- README: a note for users without a Tuya cloud project that points to other plugins with QR-code login.
- Internal: the irrigation valve logic moved to its own file. No change in behaviour. New tests describe the behaviour of the accessory (switch, outlet, valve, light, cover, sensors).

## 1.4.0-beta.5

Beta. Please test it before it becomes 1.4.0.

- Devices of an unsupported type: the log now says how to get them supported (diagnostic JSON in a "Device not detected correctly" issue). The issue form asks for the diagnostic JSON, and a new "Device works" form collects reports of devices that were tested successfully.
- Cloud errors: the log now says what to do when the cloud project subscription has expired (code 28841002) or an API is not authorized (28841105), and the hint for code 1106 mentions unlinking and linking the app account again.
- Local connection: a device that was found in the network and gets a new IP address (for example after a router restart) is followed automatically. The plugin connects to the new address within seconds instead of retrying the old one. Devices with an IP address in the settings keep that address.
- Debug log: the Matter measurement line of an outlet is no longer written twice when local and cloud report the same values.

## 1.4.0-beta.4

Beta. Please test it before it becomes 1.4.0.

- Irrigation valve: if the Tuya Cloud reports the device as offline and its last reported state was "off", a failed command to turn off now ends the order instead of repeating it every five minutes, also after a restart of Homebridge. A device with an unknown or "on" state is still tried again, because it may be running.
- Covered by new tests.
- README corrected: tested devices, local-connection test status, structure, and how to install a beta.

## 1.4.0-beta.3

Beta. Please test it before it becomes 1.4.0.

- Tuya Cloud responses are validated before device lists, schemas or login tokens are used. Invalid responses no longer silently create incomplete device state or store malformed credentials.
- Device schema entries remain available when Tuya omits optional `values` metadata.
- Local switching can recover after a local connection becomes available again. Stale discovery IP addresses are cleared when devices are removed.
- Missing device-status fallbacks are limited to one request per device every ten minutes. The regular two-minute refresh and latest known status are retained.
- Invalid Tuya characteristic ranges are sanitized before they are exposed to HomeKit.
- Covered by regression tests.

## 1.4.0-beta.2

Beta. Please test it before it becomes 1.4.0.

- Irrigation valve: a valve counts as off only after the device has confirmed it, locally or through the Tuya Cloud. A failed or unconfirmed turn-off is tried again.
- Irrigation valve: no turn-off is sent while a turn-on is under way. A new turn-on starts its own run first, so an older turn-off check cannot clear the timer or change the state of the new run.
- Local commands count as confirmed only after the device has reported exactly that data point after the command.
- New retry helper for requests to the Tuya Cloud.
- Covered by new tests.

## 1.4.0-beta.1

Beta. Please test it before it becomes 1.4.0.

- Single devices: an entry can now have a device ID instead of a name, or both. An entry with an ID finds the device by that ID, so it keeps working after you rename the device in the Tuya app. An entry without an ID still matches by name. The warning for an entry that matches no device now mentions the ID.
- New setting "Local connection for all outlets and switches" (`localConnection`, off by default). With it on, the plugin reads the local key of every outlet and switch from the Tuya Cloud and finds its IP address by itself, so no entry per device is needed. A device that does not answer stays on the cloud and is only noted in the debug log. An entry under Single devices with its own IP address or key still has priority.
- Covered by new tests.

## 1.3.2

- Local key from the Tuya Cloud: if the key cannot be read (for example because of a network problem), the log says so once per device and does not repeat the message every two minutes. The plugin tries again at the next reading of the device list.
- Local key from the Tuya Cloud: if the connection keeps failing, the plugin reads the key again from the Tuya Cloud (at most every ten minutes). If the device has a new key, for example after it was added to the app again, the local connection is built again without a restart of Homebridge. A key that you enter by hand is not replaced.
- Irrigation valve with a run time `Duration`: if reading the thing model of the device fails (for example because of a short problem with the Tuya Cloud), the plugin no longer remembers "no run time" until the next restart. It tries again after ten minutes.
- The thing model is read only for devices that are shown as a valve. Before, every device with one or two schema entries and no countdown was read at the start, also a plain outlet.
- Irrigation valve: a stored duration that is longer than the device can run (for example 60 minutes for a pump with a longest run time of 30 minutes) is cut to the longest run time when the plugin starts.
- Settings page (changed in 1.2.1-beta.1 and 1.3.0): a new entry under Single devices no longer has Matter selected. Leave Shown through empty to follow the setting All outlets over Matter. The sections are sorted into Matter for outlets, Single devices, Experimental and Advanced (the plugin name and debug logging). The IP address has to look like an IPv4 address, and the local key needs 16 characters. Both may stay empty.
- Covered by new tests.

## 1.3.1

- Local key from the Tuya Cloud: a key with a `*` inside is now accepted. Before, every key with a `*` was treated as masked and rejected, and the log asked you to enter the key by hand. Now only a key that ends with `****` counts as masked.
- Covered by new tests.

## 1.3.0

Changes since 1.2.0. The code is the same as in 1.3.0-beta.1.

- Local key from the Tuya Cloud: if a device under Single devices has a `localIp` but no `localKey`, the plugin reads the key from the Tuya Cloud and connects locally. The log says `local key read from the Tuya Cloud`. The key is never written to the log.
- Without `localIp` and without `localKey`, there is no local connection.
- A key entered by hand has priority. If it is wrong, the local connection fails and the device stays on the cloud. A key with fewer than 16 characters gives a warning, and the device stays on the cloud.
- If the Tuya Cloud returns no usable key (missing or masked), the log asks you to enter the key in the settings, and the device stays on the cloud.
- The settings page and the README explain the empty Local key field.

## 1.3.0-beta.1

- Local key from the Tuya Cloud: if a device under Single devices has a `localIp` but no `localKey`, the plugin reads the key from the Tuya Cloud and connects locally. The log says `local key read from the Tuya Cloud`. The key is never written to the log.
- Without `localIp` and without `localKey`, there is no local connection.
- A key entered by hand has priority. If it is wrong, the local connection fails and the device stays on the cloud. A key with fewer than 16 characters gives a warning, and the device stays on the cloud.
- If the Tuya Cloud returns no usable key (missing or masked), the log asks you to enter the key in the settings, and the device stays on the cloud.
- The settings page explains the empty Local key field.

## 1.2.0

Changes since 1.1.0. The code is the same as in 1.2.0-beta.20.

- Optional local connection for single devices (`localIp` and `localKey` under Single devices). The plugin reads the data points of a device directly in your network, with local protocols 3.3, 3.4 and 3.5. The IP address is optional: without it, the plugin finds the device by the announcements that Tuya devices send in the network. The plugin asks Tuya for the data point numbers of the device instead of using fixed numbers.
- Local switching: a device with a working local connection is also switched over the local network, for switches, outlets, lights, valves, number values such as brightness and outlets shown through Matter. If the device does not report the new value within 4 seconds, the command goes through the Tuya cloud. An outlet that the Tuya cloud reports as offline can still be switched while its local connection works.
- Irrigation valve with timer. A device with an on/off switch can be shown as a valve in HomeKit (Shown as: Irrigation valve with timer). The Home app offers a duration, shows the remaining time, and the plugin switches the device off when the time is over. Water valves and irrigators are shown as valves without a setting. The timer continues after a restart of Homebridge.
- Pumps with a run time data point `Duration` are supported, for example the pump `WiFi Timing Bewässerungspumpe`. The plugin writes `Duration` before it switches the pump on, so the pump runs as long as the valve duration in the Home app, at most 1800 seconds for this pump. For devices with a countdown such as `countdown_1`, the plugin sets the countdown as well.
- Irrigation valve: the same switch command that the Home app sends several times in a row is carried out once. The duration in the Home app starts at one minute and follows the longest run time of the device. Apple decides which durations the Home app lists.
- New setting `experimentalDevices` (Experimental device types), off by default. It shows fans, thermostats and air conditioners, humidifiers and dehumidifiers, air purifiers, garage doors with a door contact and air quality sensors. These types are built from the Tuya documentation and have not been tested on real devices.
- Outlets shown through Matter: after an outlet is switched on, power and current are shown as unknown until Tuya or the local connection reports a new value. While an outlet is switched off, they are 0.
- Debug log: more details about the data points and the thing model of devices with a very short schema, about the local connection, and about the duration range of valves.
- README: sections about the local connection, how to get the local key and the local IP address, and known limitations.

## 1.2.0-beta.20

- Irrigation valve: the Home app can send the same switch command again right after the first one has finished. In your log the plugin then switched the pump up to four times in about three seconds and wrote the run time of the device again each time. Beta.19 only merged commands that run at the same time. A command that goes in the same direction as the one before and arrives within five seconds is now ignored. The debug log says `repeated command ignored`.
- A command in the other direction is carried out as usual, for example switching off a few seconds after switching on. The same command after more than five seconds is also carried out. Plain switches and lights are not changed.
- Covered by new tests.

## 1.2.0-beta.19

- Irrigation valve: the Home app can send the same switch command two or more times in a row. Before, the plugin then switched the pump several times, logged `turned on` or `turned off` several times, and wrote the run time and the countdown of the device again for each command. Commands for the same valve and the same direction that arrive while the first one is still running are now carried out once.
- Only commands that overlap in time are merged. A new command after the first one has finished, for example switching on again later, is carried out as usual. Plain switches and lights are not changed.
- Covered by new tests.

## 1.2.0-beta.18

- Irrigation valve: after switching on, the plugin no longer tries to write the run time `Duration` a second time. The plugin writes `Duration` before it switches the pump on, and that works. The second write went through the commands interface of Tuya, which the pump does not accept, so every start logged `code 2008, command or value not support` in the debug log. The message is gone. A countdown such as `countdown_1` is still written after switching on, as before.
- Covered by new tests.

## 1.2.0-beta.17

- Debug log: the line that names the duration range of a valve for the Home app (for example `the duration in the Home app is 60 to 1800 seconds`) was only written to the Homebridge debug log in beta.16. It now appears in the plugin debug log, together with the other `[debug]` lines.
- No other changes. The Home app still lists durations from five minutes in steps of five minutes, because Apple decides which durations it offers.

## 1.2.0-beta.16

- Irrigation valve: the duration in the Home app now starts at one minute and goes in steps of one minute. Before, the plugin allowed any value from 0 to 3600 seconds, and the Home app only offered durations from five minutes.
- The longest duration follows the device. A pump with a `Duration` of at most 1800 seconds now offers at most 30 minutes in the Home app. Other valves keep the maximum of one hour.
- Apple decides which durations the Home app lists. The plugin only sets the shortest duration, the longest duration and the step. If the Home app still does not offer one minute, please report it.
- The debug log says which range the Home app gets for a valve.

## 1.2.0-beta.15

- Irrigation valve: a pump can have its run time as a data point called `Duration` instead of a countdown. The plugin now recognises a writable `Duration` in the thing model of a device with a very short schema, for example a pump with a timer. This is the case for the pump `WiFi Timing Bewässerungspumpe` (data point 102, 20 to 1800 seconds). `Duration` is a preset that the device uses when it starts, so the plugin writes it before it switches the pump on. The pump then runs as long as the valve duration in the Home app.
- The run time is written through the thing model interface of Tuya (`/v2.0/cloud/thing/.../shadow/properties/issue`). If Tuya refuses it, the plugin tries the commands interface, and if that fails too, it logs a warning and the pump runs with its own preset.
- The device stops after at most 1800 seconds. A longer valve duration is limited to that value for the device. The log says `run time of the device (Duration) set to ... seconds`.
- A countdown such as `countdown_1` is still written after switching on, as before.
- Not tested on a real pump yet. The built-in schedule of the pump (`Interval` and `AutoRun`) is not changed by the plugin.

## 1.2.0-beta.14

- Irrigation valve: if the Tuya schema of a device has no countdown, the plugin now looks for a writable countdown in the thing model of the device (for a device with one or two schema entries, for example a pump with a timer). When the valve opens, the plugin sets this countdown to the duration of the Home app, so the pump runs that long instead of its own preset run time and switches off by itself.
- A device with a single switch and a single countdown is matched even if the countdown is not numbered like the switch (for example `countdown` for `switch`).
- The debug log from beta.13 stays, and it says whether a countdown was taken from the thing model.
- If Tuya refuses the countdown, the timer of the plugin still switches the device off, and the debug log says so.

## 1.2.0-beta.13

- Debug log: for devices whose schema has only one or two entries and no countdown, for example a pump with a timer, the plugin now lists the data points that Tuya reports (code, value, number and type) and the thing model with access mode and range. This shows how a device calls its own run time, so the plugin can set it in a later version.
- No other changes.

## 1.2.0-beta.12

- New setting `experimentalDevices` (Experimental device types), off by default. The device types from beta.11 (fans, thermostats and air conditioners, humidifiers and dehumidifiers, air purifiers, garage doors and air quality sensors) are only shown when it is on. With it off, such a device stays as it was before beta.11: a plain switch, or not shown at all. The log names a device that would be recognised and points to the setting.
- A garage door is only recognised when the device has a door contact (`doorcontact_state`). Without one it stays a plain switch, because the plugin could only guess the state of the door.
- The local connection carries on/off and number values. Text values such as modes and fan steps always go through the Tuya cloud. This corrects the wording of beta.11.
- A thermostat without `temp_current` shows the target temperature as the current temperature, because the Home app would otherwise show the device as not responding.
- Matter outlets: the log no longer says `changed outside Matter` before the line for a command that came from the Home app. A change made outside Matter, for example at the outlet itself, is still logged.
- A new test covers the garage door without a contact sensor.

## 1.2.0-beta.11

- New device types, detected from the device schema: fans, thermostats and air conditioners, humidifiers and dehumidifiers, air purifiers, garage doors and air quality sensors (PM2.5, CO2 and CO).
- Fan: on/off, speed (percent or steps) and swing. Thermostat and air conditioner: on/off, target temperature and mode (heat, cool, auto) when the device offers them. Humidifier and dehumidifier: on/off and target humidity. Air purifier: on/off, speed and auto mode. Garage door: open and close with the door contact as state, without a contact the plugin assumes the state from the last command. Air quality: PM2.5 with air quality level, CO2 and CO.
- The new types only apply to devices that were shown as a plain switch or not shown at all before. Outlets, lights, curtains, sensors, valves and Matter outlets are not affected.
- A device that was shown as a plain switch and is now recognised as one of these types replaces the switch in the Home app, so rooms and automations of the device have to be set up again.
- Commands use the local connection first when the device has one, and the Tuya cloud otherwise, like for lights and switches.
- The new types are built from the Tuya documentation and have not been tested on real devices yet. Only the detection is covered by tests. If a device does not work, please open an issue with the log lines of the device.
- Not included: door locks, cameras, infrared remotes and Tuya scenes.

## 1.2.0-beta.10

- Local switching now also works for outlets shown through Matter. With a working local connection, switching from the Home app goes over the local network. If the device does not report the new value within 4 seconds, the command goes through the Tuya cloud, as before. The log says `turned on (Matter, local)` for a local command.
- An outlet that the Tuya cloud reports as offline can still be switched while its local connection works.
- Covered by new tests.

## 1.2.0-beta.9

- New: irrigation valve with timer. A device with an on/off switch can be shown as a valve in HomeKit. The Home app then offers a duration, shows the remaining time, and the plugin switches the device off when the time is over. Water valves and irrigators (Tuya categories `sfkzq` and `ggq`) are shown as valves without a setting. For any other device, for example a pump with a plug, choose Shown as: Irrigation valve with timer in the Single devices entry.
- The duration is kept for each valve, default 10 minutes, at most one hour. A duration of 0 counts as the default, so that a pump never runs without a limit.
- If the device has its own countdown (for example `countdown_1` for `switch_1`), the plugin sets it as well, so the device switches off by itself even if Homebridge stops. Without a countdown the plugin relies on its own timer.
- After a restart of Homebridge, the timer of a running valve continues. If the time has passed, the valve is switched off. If switching off fails, the plugin tries again every 30 seconds, up to ten times.
- A valve that is switched off in the Tuya app ends its timer.
- The valve replaces the switch of that device in the Home app, so rooms and automations of the device have to be set up again.
- New: local switching. A device with a working local connection is now also switched over the local network, for switches, outlets, lights, valves and number values such as brightness. The plugin waits up to 4 seconds for the device to report the new value. If it does not, the same command goes through the Tuya cloud. After two unconfirmed local commands in a row, the plugin uses only the cloud for that device until Homebridge restarts. The log says `(HomeKit, local)` for a local command. Outlets shown through Matter are still switched through the cloud. Colour changes still go through the cloud.
- New: the plugin asks Tuya for the data point numbers of each device with a local connection, instead of using fixed numbers (switch 1, current 18, power 19, voltage 20). If Tuya does not tell them, the usual numbers are used. A device without current, power and voltage is no longer asked to measure again, and its search for a working protocol takes three attempts instead of six.
- New: the IP address of a device is now optional. With a local key but without an IP address, the plugin listens for the announcements that Tuya devices send in the network (UDP ports 6666 and 6667) and finds the device by itself. If the device is not found within a minute, the log says so.
- Debug logging hides the device ID in the new Tuya requests.
- Covered by new tests.

## 1.2.0-beta.8

- Local connection: a device that has not answered yet is now announced once in the log with the hint that the plugin tries other protocols and that this can take a few minutes. The warning follows only after all six ways (protocol 3.3, 3.4 and 3.5, each with and without the measure command) have failed. Before, the first failed attempt already produced a warning that named only one protocol.
- Local connection: a device that worked before and then fails still gets a warning at the first failure.
- Local connection: the reason of a failed connection now says how long after the connection was established it ended and how many bytes were sent and received. An end right after connecting without data points to a device that does not accept the connection. An end after the first packet points to the format.
- README: documented the search time of about two to three minutes for a device that is found only with protocol 3.4 or 3.5.

## 1.2.0-beta.7

- Local connection: new support for protocol 3.5. These devices use a different packet format with AES-GCM encryption and a handshake with a session key, like protocol 3.4. Devices with protocol 3.3 or 3.4 are not affected.
- A device that has never answered is now tried in six ways in turn: protocol 3.3, 3.4 and 3.5, each with and without the command that asks the outlet to measure again. As soon as one way works, the plugin keeps it. The log says `protocol 3.5` when it is in use.
- The message for an answer that cannot be read no longer claims that the device uses protocol 3.4 or 3.5.
- Covered by new tests.

## 1.2.0-beta.6

- Local connection: new support for protocol 3.4. These devices need a handshake with a session key and sign their messages with HMAC-SHA256. Devices that answer with protocol 3.3 are not affected.
- A device that has never answered is now tried in four ways in turn: protocol 3.3 and 3.4, each with and without the command that asks the outlet to measure again. As soon as one way works, the plugin keeps it. The log says `protocol 3.4` when the newer protocol is in use.
- The warning for a failed local connection now names the protocol that was tried.
- Protocol 3.5 is not supported yet.

## 1.2.0-beta.5

- Local connection: if a device has not answered yet and resets the connection, the plugin now alternates between two ways of querying it. One asks the outlet to measure current, power and voltage again first. The other sends only the plain query. Some outlets do not understand the first command. The log says `plain queries` when the second way is in use. In that case the outlet is not asked to measure again, so values arrive only when it reports them.
- Local connection: the warning after a reset by the device (`ECONNRESET`) now names the usual causes: wrong local key, wrong IP address, or another program that already uses the local connection.
- README: step by step guide to get the local key on the Tuya developer platform, a section about the local IP address (take it from your router, not from the `ip` field of the Tuya answer), and a note that single device names must match exactly, including spaces.

## 1.2.0-beta.4

- Local connection: the connection attempt now stops after 5 seconds if the device cannot be reached. Before, the plugin waited for the operating system to give up.
- Local connection: data that cannot be read is limited to 64 KB per connection. If more arrives, the connection is closed and opened again.
- Local connection: when a device is removed from your Tuya account, its local connection is closed.
- README: new section about the local connection with setup, how to get the local key, the limit of one connection per device and protocol 3.3 only. Known limitations now mention that the Home app can show Matter power values late.

## 1.2.0-beta.3

- Outlets shown through Matter with an active local connection no longer wait for a new value after switch-on. Power and current are not reported as unknown, and the first local reading arrives within a few seconds. Outlets without a local connection keep the previous behavior.

## 1.2.0-beta.2

- Local connection: before every query the plugin now asks the outlet to measure current, power and voltage again, and it queries every 5 seconds instead of every 10. Many outlets only measure again when asked, which the Smart Life app does when you open the Electric tab.

## 1.2.0-beta.1

- New optional local connection for single devices. Add `localIp` and `localKey` to an entry under Single devices. The plugin then reads data points of the outlet directly in your network and uses these values instead of the older cloud values. Switching still goes through the Tuya cloud.
- Only local protocol 3.3 is supported. If the answer of a device cannot be read, a warning is logged once and the cloud is used for that device. The plugin tries again after 5, 15, 30 and then every 60 seconds.

## 1.1.1-beta.2

- Outlets shown through Matter: after an outlet is switched on, power and current are now shown as unknown until Tuya reports a new value. Before, the Home app could keep showing 0 W from the time the outlet was off, or an old value. While an outlet is switched off, power and current are still 0. Voltage is not affected.
- A value counts as new when it differs from the value that was stored at switch-on. If the real reading equals the old one, for example 0 W, it stays unknown until it changes.
- The debug log says when power and current wait for a new value.
- Many Tuya outlets still report power and current only from time to time. This is a limit of the outlet, see the README.

## 1.1.1-beta.1

- README: added that Tuya support has confirmed that the API only returns data the device has already reported to the cloud, that there is no API that does the same as opening the device panel in the app, and that the reporting frequency is set by the device manufacturer. This explains why power, voltage and current of many outlets are delayed. The plugin cannot change this.
- No code changes compared to 1.1.0.

## 1.1.0

Changes since 1.0.3. The code is the same as in 1.1.0-beta.16.

- Devices that you add to or remove from your Tuya account are picked up while Homebridge is running. A restart is no longer needed. If Tuya returns an empty device list, all existing accessories are kept and a warning is logged.
- Optional and experimental Matter support for outlets (setting `matter` or per outlet under Single devices). Power, voltage and current are exposed as Matter electrical measurements and shown in the Apple Home app with iOS 27 and later. Power and current are shown as 0 while an outlet is switched off, and values that Tuya has not reported yet are shown as unknown. Matter is off by default.
- Devices that you rename in the Smart Life or Tuya Smart app are renamed in Homebridge without a restart, for HomeKit accessories and Matter outlets. The Apple Home app keeps the name it has stored, so rename the accessory there once.
- An outlet that you set to Matter by name under Single devices stays in Matter when you rename it in the Tuya app. The log names the entry that has to be changed.
- Single devices: entries that match no device, or that choose Matter for a device that is not an outlet, cause a warning in the log.
- The plugin settings page is grouped into sections, and every field has a short explanation.
- The debug log includes power, voltage and current of Matter outlets.
- README: plugin logo, Matter and Single devices options, device renames, and a note that many Tuya outlets report power values only from time to time.
- Beta versions are published under the npm tag `beta`.

## 1.1.0-beta.16

- The warning for an outlet that stays in Matter after a rename in the Tuya app now names the Single devices entry that matches no device, so it is clear which entry has to be changed. If several entries match no device, all of them are listed.
- The message is covered by tests.

## 1.1.0-beta.15

- Single devices: an outlet that you set to Matter by name now stays in Matter when you rename it in the Tuya app and restart Homebridge. Before, the entry no longer matched the new name, so the outlet moved back to HomeKit and lost its rooms and automations in the Home app. The plugin recognises the outlet by its Matter accessory, which is based on the device ID. The log asks you to change the name in the entry.
- This only applies while a Matter entry matches no device. To move an outlet back to HomeKit, set its entry to HomeKit.
- The warning for an entry that matches no device now mentions that a rename in the Tuya app needs a new name in the entry.
- README: updated.

## 1.1.0-beta.14

- README: documented that many Tuya outlets report power, voltage and current to the Tuya Cloud only now and then, and much more often while the outlet is open in the Smart Life or Tuya Smart app (Electric tab). A value that stays at 0 W after switching on is a limit of the outlet and the Tuya Cloud, not of the plugin.
- No code changes.

## 1.1.0-beta.13

- README: documented how device renames are handled. Devices that you rename in the Tuya app are renamed in Homebridge without a restart, for HomeKit accessories and Matter outlets. The Apple Home app keeps the name it has stored, so rename the accessory there once.
- No code changes.

## 1.1.0-beta.12

- Log message after a rename of a Matter outlet: the hint to restart Homebridge is removed. A restart does not change the name in the Apple Home app. The message now says that the Home app keeps names it has stored and that you can rename the accessory there.

## 1.1.0-beta.11

- Outlets shown through Matter are now renamed while Homebridge is running. Before, the plugin only wrote a log line and used the new name after a restart. The plugin now asks Homebridge to update the Matter accessory name.
- The device name is now also read during the regular status update (every two minutes), for HomeKit accessories and Matter outlets. A rename is therefore applied even if the Tuya name change message does not arrive. No extra requests to Tuya are needed.

## 1.1.0-beta.10

- Renaming a device in the Smart Life or Tuya Smart app now also sets the HomeKit `ConfiguredName` of its services. This is only done when the Tuya name really changed. Names that you set by hand in the Home app stay as they are until you rename the device in Tuya again.
- The Apple Home app keeps the name it has stored for an accessory. If it still shows the old name, rename the accessory there once.

## 1.1.0-beta.9

- Renaming a device in the Smart Life or Tuya Smart app is now picked up. When Homebridge starts, the plugin compares each device name with the cached accessory and applies the new name to the accessory and its services. Rooms and automations stay as they are, because the accessory itself is not replaced.
- While Homebridge is running, the Tuya name change message is used. If the message does not contain the new name, the plugin reads the device list again.
- Single devices are still matched by name, so after a rename the entry has to be changed too.

## 1.1.0-beta.8

- README: added the plugin logo at the top.
- README: documented that power and current of an outlet shown through Matter are 0 while the outlet is switched off.
- No code changes.

## 1.1.0-beta.7

- The plugin settings page is now grouped into sections: Tuya Cloud project, App account, Matter for outlets and Troubleshooting. The Matter and Troubleshooting sections are collapsed by default. All fields have a short explanation, and the Matter list is called Add device.
- Debug log: switching a Matter outlet no longer writes the measurement line twice.

## 1.1.0-beta.6

- Matter outlets: while an outlet is switched off, power and current are now shown as 0. Before, the last value stayed in the Home app after switching off, because Tuya does not send a final 0. Voltage is still shown as reported. Switching from Home updates the values at once.
- The rule is covered by tests.

## 1.1.0-beta.5

- Single devices: an entry whose name matches no device in your Tuya account now causes a warning in the log. A warning is also logged when Matter is chosen for a device that is not an outlet. Before, such entries were ignored silently.
- The name matching moved into its own module and is covered by tests.
- README: the Single devices setting and the Matter options are documented.

## 1.1.0-beta.4

- Matter outlets: a power, voltage or current value that Tuya has not reported yet is now shown as unknown instead of 0. Before, Home could show 0 W although no value was known.
- Matter outlets are now included in the debug log with power, voltage and current at startup and on every update. If Tuya sends no values, the log says so.

## 1.1.0-beta.3

- You can now choose per outlet whether it is shown through HomeKit or Matter. In the plugin settings, add the outlet under Single devices with its name from the Tuya app and pick Matter. An entry there overrides the general `matter` setting for that outlet. This way you can try Matter with one outlet first.
- The general `matter` setting still switches all outlets and is still off by default.

## 1.1.0-beta.2

- New optional setting `matter` (experimental). When it is on and Homebridge 2 has Matter enabled for the bridge, outlets are exposed over Matter instead of HomeKit, with power, voltage and current as Matter electrical measurements. The Apple Home app with iOS 27 can show them. Switching on and off works from Apple Home, and changes made in the Tuya app are shown there too.
- The setting is off by default. Without it nothing changes and outlets stay in HomeKit with the Eve characteristics. If Matter is not available, the plugin logs a warning and keeps outlets in HomeKit.
- Outlets exposed over Matter are new accessories in the Home app, so rooms and automations have to be set up again. The old HomeKit outlets are removed automatically. Switching the setting off again removes the Matter outlets.
- Switches, lights, curtains and sensors stay in HomeKit.
- The energy counter is not exposed over Matter, because the Tuya `add_ele` value is an increment and not a total.

## 1.1.0-beta.1

- Devices that you add to or remove from your Tuya account are picked up while Homebridge is running. A restart is no longer needed. The plugin notices the change during its regular status update and reads the device list again only then, so no extra Tuya requests are used normally.
- When Tuya returns an empty device list, the plugin keeps all existing accessories and logs a warning. Before, all accessories could be removed in that case, together with their rooms and automations in the Home app.
- Beta versions are now published under the npm tag `beta`, so they are not installed as the default version.

## 1.0.3

- Plugin settings: required fields are now declared with the standard JSON Schema `required` array instead of `required: true` on each field. The settings page behaves the same.

## 1.0.2

- README: added an installation section and notes for switching from the old unscoped package `homebridge-tuya-auto`, including how to remove leftover cached accessories.
- No code changes.

## 1.0.1

- The package is now published as `@2qt2bestr8/homebridge-tuya-auto`. The unscoped name `homebridge-tuya-auto` is no longer used. To switch, install the new package and remove the old one. The platform name `TuyaAuto` in the Homebridge configuration is unchanged.
- The plugin settings page and the npm description link to the issue tracker.
- Added a bug report form for issues.
- README: restored the disclaimer and trademark notice.

## 1.0.0

First stable release.

- Automatic detection of Tuya devices from the cloud device schema. No manual overrides are needed.
- Outlets with power, voltage and current as Eve characteristics, switches, temperature and humidity sensors with battery status.
- Lights, curtains and blinds, and door/window contact, motion, water leak and smoke sensors. These are built from the Tuya documentation and have not been tested on real devices yet. If one of them does not work, please open an issue with the log lines of the device.
- Live updates through the Tuya message service (MQTT), with polling every two minutes as a fallback.
- Commands from HomeKit and changes made outside HomeKit are written to the log.
- Automatic sign-in again when Tuya rejects the access token.
- Debug log with power, voltage, current and the energy counter of outlets. User, home and device IDs are masked.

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
- New device types, detected automatically from the Tuya schema: lights, curtains and blinds, door/window contact, motion, water leak and smoke sensors.
- Added a README with setup instructions.

## 0.1.0-beta.6

- Live updates through the Tuya MQTT message service. Polling every two minutes stays active as a fallback.

## 0.1.0-beta.5

- Switch changes are logged, both from HomeKit and from outside HomeKit.
- A warning is logged when a command is sent to an offline device.

## 0.1.0-beta.4

- Log a startup summary with the number of active accessories.
- Sign in again and retry automatically when Tuya rejects the access token.

## 0.1.0-beta.3

- First release published through npm Trusted Publishing.

## 0.1.0-beta.1 - 0.1.0-beta.2

- Initial beta: outlets, switches and temperature/humidity sensors with battery status.
