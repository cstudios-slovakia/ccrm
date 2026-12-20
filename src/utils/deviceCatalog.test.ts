import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import test from "node:test";
import { batteryVoltageToPercent, DEVICE_MODELS, getDeviceCategory, getDeviceModel } from "./deviceCatalog.ts";

test("device catalog ships all three TRMNL models under displays", () => {
  assert.deepEqual(
    DEVICE_MODELS.map((m) => m.modelKey),
    ["trmnl_og", "trmnl_x", "trmnl_byod"]
  );
  for (const m of DEVICE_MODELS) {
    assert.equal(m.manufacturer, "TRMNL");
    assert.equal(m.deviceType, "display");
    assert.equal(m.category, "displays");
    assert.equal(getDeviceCategory(m.deviceType), "displays");
    assert.equal(getDeviceModel(m.modelKey), m);
  }
  assert.equal(getDeviceModel("unknown_model"), null);
  assert.equal(getDeviceCategory("sensor"), "other");
});

test("batteryVoltageToPercent converts single-cell Li-ion voltages cleanly", () => {
  assert.equal(batteryVoltageToPercent(null), null);
  assert.equal(batteryVoltageToPercent(0), null);
  assert.equal(batteryVoltageToPercent(3.2), 0);
  assert.equal(batteryVoltageToPercent(3.3), 0);
  assert.equal(batteryVoltageToPercent(3.6), 20);
  assert.equal(batteryVoltageToPercent(3.7), 35);
  assert.equal(batteryVoltageToPercent(3.95), 75);
  assert.equal(batteryVoltageToPercent(4.2), 100);
  assert.equal(batteryVoltageToPercent(4.35), 100);
});

test("TS device catalog matches PHP ccrm_devices_catalog()", () => {
  const phpJson = execSync(
    'php -r "define(\'CCRM_DEVICES_LIB_ONLY\', true); require \'public/api/devices.php\'; echo json_encode(ccrm_devices_catalog());"',
    { encoding: "utf8" }
  );
  const phpCatalog = JSON.parse(phpJson) as Record<string, {
    modelKey: string;
    manufacturer: string;
    modelName: string;
    deviceType: string;
    category: string;
    editorKey: string;
  }>;

  assert.deepEqual(
    Object.keys(phpCatalog),
    DEVICE_MODELS.map((m) => m.modelKey)
  );
  for (const m of DEVICE_MODELS) {
    const p = phpCatalog[m.modelKey];
    assert.equal(p.manufacturer, m.manufacturer);
    assert.equal(p.modelName, m.modelName);
    assert.equal(p.deviceType, m.deviceType);
    assert.equal(p.category, m.category);
    assert.equal(p.editorKey, m.editorKey);
  }
});
