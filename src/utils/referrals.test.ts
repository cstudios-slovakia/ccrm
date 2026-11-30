import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildReferralIndex, referrerLabel } from "./referrals.ts";

type L = { id: string; name: string; clientId?: string | null; adjustment?: number; referralLeadId?: string; city?: string };
type P = { id: string; name: string; leadId?: string | null; clientId?: string | null; referralLeadId?: string | null };

const leads: L[] = [
  { id: "client-acme", name: "Acme", city: "Bratislava" },
  { id: "lead-acme-2", name: "Acme", clientId: "client-acme" }, // Acme's own pipeline lead
  { id: "lead-acme-old", name: "acme " }, // unlinked, same name: Acme by the name fallback
  { id: "lead-bob", name: "Bob", referralLeadId: "lead-acme-2" }, // referred through an Acme lead row
  { id: "client-cara", name: "Cara", referralLeadId: "client-acme" },
  { id: "lead-cara", name: "Cara", clientId: "client-cara" },
  { id: "lead-self", name: "Acme", clientId: "client-acme", referralLeadId: "client-acme" }, // self-referral
  { id: "lead-dan", name: "Dan" },
];
const projects: P[] = [
  { id: "p-bob", name: "Bob roof", leadId: "lead-bob", clientId: "lead-bob" }, // inherits Bob's referral
  { id: "p-dan", name: "Dan fence", leadId: "lead-dan", clientId: "lead-dan", referralLeadId: "lead-acme-old" },
  { id: "p-loose", name: "Loose", referralLeadId: "client-cara" },
  { id: "p-cara", name: "Cara garden", leadId: "lead-cara", clientId: "lead-cara" }, // inherits nothing: lead-cara has none
];

const idx = buildReferralIndex(leads, projects);

describe("buildReferralIndex", () => {
  it("folds every row of a client into that client", () => {
    assert.equal(idx.partyIdOf("lead-acme-2"), "client-acme");
    assert.equal(idx.partyIdOf("lead-acme-old"), "client-acme");
    assert.equal(idx.partyIdOf("client-acme"), "client-acme");
    assert.equal(idx.partyIdOf("lead-dan"), "lead-dan");
    assert.equal(idx.partyIdOf("gone"), "gone");
    assert.equal(idx.partyIdOf(""), null);
  });

  it("names the referrer's client, whichever of its rows was picked", () => {
    assert.equal(idx.referrerOfLead(leads[3])?.id, "client-acme");
    assert.equal(idx.referrerOfLead(leads[4])?.id, "client-acme");
    assert.equal(idx.referrerOfLead(leads[7]), null);
  });

  it("ignores a party referring itself", () => {
    assert.equal(idx.referrerOfLead(leads[6]), null);
    assert.ok(!idx.referredBy("client-acme").some((g) => g.key === "client-acme"));
  });

  it("lets a project inherit its paired lead's referral, and keeps its own when set", () => {
    assert.equal(idx.referrerOfProject(projects[0])?.id, "client-acme");
    assert.equal(idx.referrerOfProject(projects[1])?.id, "client-acme");
    assert.equal(idx.referrerOfProject(projects[3]), null);
  });

  it("lists whom a client referred, grouped by party, with their projects", () => {
    const groups = idx.referredBy("client-acme");
    assert.deepEqual(groups.map((g) => g.key), ["lead-bob", "client-cara", "lead-dan"]);
    const bob = groups.find((g) => g.key === "lead-bob")!;
    assert.deepEqual(bob.projects.map((p) => p.id), ["p-bob"]);
    // A client row is the party; its own row is not repeated under leads.
    assert.deepEqual(groups.find((g) => g.key === "client-cara")!.leads, []);
  });

  it("keeps a project paired with nobody as its own entry", () => {
    const groups = idx.referredBy("client-cara");
    assert.equal(groups.length, 1);
    assert.equal(groups[0].party, null);
    assert.equal(groups[0].projects[0].id, "p-loose");
  });

  it("reports who referred a party", () => {
    assert.deepEqual(idx.referrersOf("client-cara").map((r) => r.id), ["client-acme"]);
    assert.deepEqual(idx.referrersOf("lead-dan").map((r) => r.id), ["client-acme"]);
    assert.deepEqual(idx.referrersOf("client-acme"), []);
  });
});

describe("referrerLabel", () => {
  it("adds the city when there is one", () => {
    assert.equal(referrerLabel({ name: "Acme", city: "Bratislava" }), "Acme (Bratislava)");
    assert.equal(referrerLabel({ name: "Dan" }), "Dan");
  });
});
