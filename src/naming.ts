/** Label of a service after its device was renamed. Labels that do not start with the old device name stay unchanged. */
export function renamedLabel(label: string, oldName: string, newName: string): string {
  return oldName.length > 0 && label.startsWith(oldName) ? `${newName}${label.slice(oldName.length)}` : label;
}
