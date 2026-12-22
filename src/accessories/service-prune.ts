export interface ServiceReference {
  UUID: string;
  subtype?: string;
}

export interface ServiceCollection<T extends ServiceReference> {
  services: T[];
  removeService(service: T): void;
}

export function serviceKey(UUID: string, subtype?: string): string {
  return `${UUID}:${subtype ?? ''}`;
}

/** Removes cached services that are no longer part of the device's current classification. */
export function pruneServices<T extends ServiceReference>(accessory: ServiceCollection<T>, keep: ReadonlySet<string>): void {
  for (const service of [...accessory.services]) {
    if (!keep.has(serviceKey(service.UUID, service.subtype))) {
      accessory.removeService(service);
    }
  }
}
