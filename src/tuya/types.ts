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
  status: DeviceStatus[];
}
