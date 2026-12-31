// The list "Single devices" of the settings page. The form of Homebridge shows every entry with all its fields,
// one below the other. Here each entry has a number (the one the log uses), a name and can be opened on its own.
// Titles, descriptions, choices and limits come from config.schema.json.
(() => {
  /** Which fields belong together. A field that is not named here is shown in the first part. */
  const GROUPS = [
    { fields: ['name', 'id', 'shownThrough', 'shownAs'] },
    { title: 'Running and finished', fields: ['appliance', 'applianceWatts', 'applianceMinutes', 'standbyOffMinutes'] },
    { title: 'Left on', fields: ['maxOnMinutes', 'maxOnAction'] },
    { title: 'Should always run', fields: ['alwaysOnMinutes', 'alwaysOnAction'] },
    { title: 'Local connection', fields: ['localIp', 'localKey'] },
  ];

  const isSet = value => value !== undefined && value !== null && value !== '' && value !== false;

  /** The placeholders are written in the layout of config.schema.json. */
  const placeholders = (node, found = {}) => {
    if (Array.isArray(node)) node.forEach(item => placeholders(item, found));
    else if (node && typeof node === 'object') {
      if (node.placeholder && node.key?.startsWith('devices[].')) found[node.key.slice('devices[].'.length)] = node.placeholder;
      placeholders(node.items, found);
    }
    return found;
  };

  /** The form without the list, which this file shows itself. */
  const withoutDevices = schema => {
    const copy = JSON.parse(JSON.stringify(schema));
    delete copy.schema.properties.devices;
    copy.layout = copy.layout.map(part => {
      const items = part.items?.filter(item => item !== 'devices' && item?.key !== 'devices');
      if (!items || items.length === part.items.length) return part;
      return { ...part, title: 'Sensor names (optional)', description: 'For the sensors of the outlets that are watched under Single devices.', items };
    });
    return copy;
  };

  const element = (parent, tag, text = '', className = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  };

  /**
   * @param box the <details> element of the list
   * @param schema the whole content of config.schema.json
   * @param entries the saved entries
   * @param t translates a text
   * @param save is called with the entries after every change
   */
  const show = (box, schema, entries, t, save) => {
    const properties = schema.schema.properties.devices.items.properties;
    const hints = placeholders(schema.layout);
    const devices = entries.map(entry => ({ ...entry }));
    const list = box.querySelector('#devices-list');
    const count = box.querySelector('#devices-count');
    const add = box.querySelector('#add-device');
    let serial = 0;

    // Room for the border on the right, which the settings frame of Homebridge would cut off.
    list.style.padding = '0 2px';

    const changed = () => save(devices.map(entry => ({ ...entry })));

    const summaryText = (entry, number) => {
      const name = entry?.name || (entry?.id ? `ID …${String(entry.id).slice(-4)}` : '');
      if (!name) return `${number}. ${t('Empty entry, it is ignored')}`;
      const tags = [
        entry.shownThrough === 'matter' && 'Matter',
        entry.shownAs === 'valve' && t('Valve'),
        entry.appliance === true && t('Running and finished'),
        isSet(entry.maxOnMinutes) && t('Left on'),
        isSet(entry.alwaysOnMinutes) && t('Should always run'),
        (isSet(entry.localIp) || isSet(entry.localKey)) && t('Local'),
      ].filter(Boolean);
      return `${number}. ${name}${tags.length ? ` (${tags.join(', ')})` : ''}`;
    };

    const field = (parent, entry, key, update) => {
      const property = properties[key];
      const fieldId = `device-field-${serial++}`;
      const row = element(parent, 'div', '', 'mb-3');
      const checkbox = property.type === 'boolean';
      const head = element(row, 'div', '', 'd-flex align-items-start gap-2 mb-1');
      let input;
      if (checkbox) {
        input = element(head, 'input', '', 'form-check-input flex-shrink-0');
        input.type = 'checkbox';
        input.checked = entry[key] === true;
      }
      const label = element(head, 'label', t(property.title), 'form-label mb-0 flex-grow-1');
      label.htmlFor = fieldId;
      const help = element(head, 'button', '?', 'btn btn-sm btn-secondary py-0 flex-shrink-0');
      help.type = 'button';
      help.setAttribute('aria-label', `${t('Help')}: ${t(property.title)}`);
      help.setAttribute('aria-expanded', 'false');
      if (!checkbox) {
        if (property.oneOf) {
          input = element(row, 'select', '', 'form-select');
          input.add(new Option(t('Default'), ''));
          for (const choice of property.oneOf) input.add(new Option(t(choice.title), choice.enum[0]));
          input.value = entry[key] ?? '';
        } else {
          input = element(row, 'input', '', 'form-control');
          input.type = property['x-schema-form']?.type === 'password' ? 'password' : 'text';
          input.autocomplete = 'off';
          input.spellcheck = false;
          input.setAttribute('autocapitalize', 'off');
          if (property.type === 'number') input.inputMode = 'decimal';
          if (hints[key]) input.placeholder = t(hints[key]);
          input.value = entry[key] ?? '';
        }
      }
      input.id = fieldId;
      input.dataset.field = key;
      const problem = element(row, 'div', '', 'text-danger fw-bold');
      problem.setAttribute('role', 'alert');
      // The normal text color: the class "form-text" is not readable in the dark theme of Homebridge.
      const description = element(row, 'div', t(property.description ?? ''), 'border-start ps-2 mt-2');
      description.style.fontSize = '0.9em';
      description.hidden = true;
      help.addEventListener('click', () => {
        description.hidden = !description.hidden;
        help.setAttribute('aria-expanded', String(!description.hidden));
      });

      input.addEventListener(checkbox || property.oneOf ? 'change' : 'input', () => {
        problem.textContent = '';
        let value = checkbox ? input.checked : input.value.trim();
        if (property.type === 'number' && value !== '') {
          const number = Number(value.replace(',', '.'));
          const low = property.minimum ?? -Infinity;
          const high = property.maximum ?? Infinity;
          if (!Number.isFinite(number) || number < low || number > high) {
            problem.textContent = property.maximum === undefined
              ? t('Not saved: enter a number of at least {min}.', { min: low })
              : t('Not saved: enter a number from {min} to {max}.', { min: low, max: high });
            return;
          }
          value = number;
        } else if (property.pattern && !new RegExp(property.pattern).test(value)) {
          problem.textContent = t('Not saved yet: this value is not complete or not valid.');
          return;
        }
        if (isSet(value)) entry[key] = value;
        else delete entry[key];
        update();
      });
    };

    const card = (entry, index, open) => {
      const details = element(list, 'details', '', 'border rounded p-2 mb-2');
      details.open = open;
      const summary = element(details, 'summary', '', 'fw-bold');
      summary.textContent = summaryText(entry, index + 1);
      const update = () => {
        summary.textContent = summaryText(entry, index + 1);
        changed();
      };
      // The fields are built when the entry is opened for the first time.
      let built = false;
      const build = () => {
        if (built || !details.open) return;
        built = true;
        const named = GROUPS.flatMap(group => group.fields);
        const others = Object.keys(properties).filter(key => !named.includes(key));
        GROUPS.forEach((group, position) => {
          const keys = (position === 0 ? [...group.fields, ...others] : group.fields).filter(key => properties[key]);
          let parent = element(details, 'div', '', 'mt-3');
          if (group.title) {
            const part = element(parent, 'details');
            // Open if the part is in use: its first field says so, a choice alone does nothing.
            part.open = isSet(entry[keys[0]]) || (position === GROUPS.length - 1 && keys.some(key => isSet(entry[key])));
            element(part, 'summary', t(group.title), 'mb-2');
            parent = part;
          }
          for (const key of keys) field(parent, entry, key, update);
        });
        const remove = element(details, 'button', t('Delete entry'), 'btn btn-danger mt-3');
        remove.type = 'button';
        let asked = false;
        remove.addEventListener('click', () => {
          // A question of the browser can be blocked inside the settings frame, so ask on the button.
          if (!asked) {
            asked = true;
            remove.textContent = t('Tap again to delete entry {number}', { number: index + 1 });
            return;
          }
          devices.splice(index, 1);
          render();
          changed();
        });
      };
      details.addEventListener('toggle', build);
      build();
    };

    const render = (openIndex = -1) => {
      list.replaceChildren();
      count.textContent = `(${devices.length})`;
      devices.forEach((entry, index) => card(entry ?? (devices[index] = {}), index, index === openIndex));
    };

    add.addEventListener('click', () => {
      devices.push({});
      render(devices.length - 1);
      changed();
      list.lastElementChild.scrollIntoView({ block: 'nearest' });
    });

    render();
    box.hidden = false;
  };

  window.TUYA_AUTO_DEVICES = { show, withoutDevices };
})();
