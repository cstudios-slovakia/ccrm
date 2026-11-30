import test from "node:test";
import assert from "node:assert/strict";
import { projectManagerPickerNames, userPickerNames } from "./projectEmployees.ts";
import type { UserProfile } from "../types";

const u = (name: string, role: string) => ({ name, role, email: `${name}@example.test`, color: "#000" }) as UserProfile;
const users = [u("Tomi", "Project Manager"), u("Erik", "Admin"), u("Eva", "Employee"), u("Ján", "Contractor"), u(" Roli ", "project manager"), u("Erik", "Admin")];

test("every user can be picked, whatever the role", () => {
  assert.deepEqual(userPickerNames(users), ["Tomi", "Erik", "Eva", "Ján", "Roli"]);
  assert.deepEqual(userPickerNames([u("Adam", "Admin"), u("Eva", "Employee")]), ["Adam", "Eva"]);
  assert.deepEqual(userPickerNames(null), []);
});

test("a PM picker offers every user and keeps a saved name that is not a user", () => {
  assert.deepEqual(projectManagerPickerNames(users), ["Tomi", "Erik", "Eva", "Ján", "Roli"]);
  assert.deepEqual(projectManagerPickerNames(users, "Eva"), ["Tomi", "Erik", "Eva", "Ján", "Roli"]);
  assert.deepEqual(projectManagerPickerNames(users, "Duchajová Bibiana"), ["Tomi", "Erik", "Eva", "Ján", "Roli", "Duchajová Bibiana"]);
  assert.deepEqual(projectManagerPickerNames(users, "Unassigned"), ["Tomi", "Erik", "Eva", "Ján", "Roli"]);
  assert.deepEqual(projectManagerPickerNames(users, ""), ["Tomi", "Erik", "Eva", "Ján", "Roli"]);
});
