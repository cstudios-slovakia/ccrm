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

// Piecewise single-cell 3.7V Li-ion discharge curve (resting voltage -> %)
const LIION_CURVE: readonly (readonly [number, number])[] = [
  [3.3, 0],
  [3.5, 10],
  [3.6, 20],
  [3.7, 35],
  [3.8, 55],
  [3.9, 70],
  [4.0, 80],
  [4.1, 90],
  [4.2, 100],
];

export function batteryVoltageToPercent(voltage: number | null | undefined): number | null {
  if (typeof voltage !== "number" || !Number.isFinite(voltage) || voltage <= 0) return null;
  if (voltage <= LIION_CURVE[0][0]) return 0;
  const last = LIION_CURVE[LIION_CURVE.length - 1];
  if (voltage >= last[0]) return 100;
  for (let i = 1; i < LIION_CURVE.length; i++) {
    const [v1, p1] = LIION_CURVE[i - 1];
    const [v2, p2] = LIION_CURVE[i];
    if (voltage <= v2) {
      return Math.round(p1 + ((voltage - v1) / (v2 - v1)) * (p2 - p1));
    }
  }
  return 100;
}
