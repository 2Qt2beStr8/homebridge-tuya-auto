export type SchemaType = 'Boolean' | 'Integer' | 'Enum' | 'String' | 'Json' | 'Raw' | 'Bitmap';
export type SchemaMode = 'ro' | 'rw' | 'wo' | '';

export interface SchemaEntry {
  code: string;
  mode: SchemaMode;
  type: SchemaType;
  property: Record<string, unknown>;
}

export interface DeviceStatus {
  code: string;
  value: string | number | boolean;
}

export interface TuyaDevice {
  id: string;
  name: string;
  category: string;
  online: boolean;
  productId: string;
  productName: string;
  ownerId: string;
  schema: SchemaEntry[];
  /** True if Tuya did not give the schema this time. The device type is then not known, which is not the same as "not supported". */
  schemaMissing?: boolean;
  status: DeviceStatus[];
}
