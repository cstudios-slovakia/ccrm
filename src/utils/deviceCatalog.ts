/**
 * Code-defined External Device catalog (never user-administerable).
 * Mirrors ccrm_devices_catalog() in public/api/devices.php.
 */

export type DeviceType = "display" | "sensor" | "controller" | "other";

export type DeviceCategoryTab = "displays" | "other";

export type DeviceModelKey = "trmnl_og" | "trmnl_x" | "trmnl_byod";

export type DeviceEditorKey = "trmnl" | "generic";

export type DeviceStatus = "unconfigured" | "configured";

export interface DeviceModelSpec {
  modelKey: DeviceModelKey;
  manufacturer: string;
  modelName: string;
  deviceType: DeviceType;
  category: DeviceCategoryTab;
  editorKey: DeviceEditorKey;
  summary: string;
  specs: {
    display: string;
    resolution: string;
    grayscale: string;
    connectivity: string;
    power: string;
  };
}

export interface ExternalDevice {
  id: string;
  name: string;
  modelKey: DeviceModelKey | string;
  manufacturer: string;
  modelName: string;
  deviceType: DeviceType;
  category: DeviceCategoryTab;
  editorKey: DeviceEditorKey;
  screenId: string | null;
  screenName: string | null;
  macAddress: string | null;
  friendlyId: string | null;
  paired: boolean;
  batteryVoltage: number | null;
  rssi: number | null;
  fwVersion: string | null;
  lastSeenAt: string | null;
  location: string | null;
  notes: string | null;
  config: Record<string, unknown> | null;
  status: DeviceStatus;
  createdById: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DeviceCaps {
  view: boolean;
  edit: boolean;
  delete: boolean;
}

export interface PendingDevicePairing {
  macAddress: string;
  friendlyId: string;
  modelHint: string | null;
  fwVersion: string | null;
  batteryVoltage: number | null;
  rssi: number | null;
  lastSeenAt: string | null;
}

export const DEVICE_MODELS: readonly DeviceModelSpec[] = [
  {
    modelKey: "trmnl_og",
    manufacturer: "TRMNL",
    modelName: "TRMNL OG",
    deviceType: "display",
    category: "displays",
    editorKey: "trmnl",
    summary: '7.5" ePaper · 800 × 480',
    specs: {
      display: '7.5" Monochrome ePaper (128 PPI)',
      resolution: "800 × 480 px",
      grayscale: "4 levels",
      connectivity: "Wi-Fi 802.11 b/g/n (2.4 GHz)",
      power: "1800 / 2500 mAh Li-ion (USB-C, ~3–5 mo)",
    },
  },
  {
    modelKey: "trmnl_x",
    manufacturer: "TRMNL",
    modelName: "TRMNL X",
    deviceType: "display",
    category: "displays",
    editorKey: "trmnl",
    summary: '10.3" HD ePaper · 1872 × 1404',
    specs: {
      display: '10.3" HD ePaper (227 PPI)',
      resolution: "1872 × 1404 px",
      grayscale: "16 levels",
      connectivity: "Wi-Fi 2.4 / 5 GHz + BLE",
      power: "6000 / 12000 mAh Li-ion (USB-C / dock, ~4–8 mo)",
    },
  },
  {
    modelKey: "trmnl_byod",
    manufacturer: "TRMNL",
    modelName: "TRMNL BYOD",
    deviceType: "display",
    category: "displays",
    editorKey: "trmnl",
    summary: "Custom BYOD · Open-source TRMNL firmware",
    specs: {
      display: "Custom ePaper or HDMI display",
      resolution: "Hardware-dependent (e.g. 800 × 480)",
      grayscale: "Hardware-dependent",
      connectivity: "ESP32 Wi-Fi / Raspberry Pi / Kindle",
      power: "Custom USB / battery supply",
    },
  },
];

const MODEL_BY_KEY = new Map<string, DeviceModelSpec>(DEVICE_MODELS.map((m) => [m.modelKey, m]));

export function getDeviceModel(modelKey: string | null | undefined): DeviceModelSpec | null {
  if (!modelKey) return null;
  return MODEL_BY_KEY.get(modelKey) ?? null;
}

export function getDeviceCategory(deviceType: DeviceType): DeviceCategoryTab {
  return deviceType === "display" ? "displays" : "other";
}
