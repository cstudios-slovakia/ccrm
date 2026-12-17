import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import test from "node:test";
import { DEVICE_MODELS, getDeviceCategory, getDeviceModel } from "./deviceCatalog.ts";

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
