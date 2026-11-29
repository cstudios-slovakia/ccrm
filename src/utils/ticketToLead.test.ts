import assert from "node:assert/strict";
import { test } from "node:test";
import type { Lead, Project, Ticket } from "../types";
import {
  buildLeadFromTicket,
  resolveTicketLeadSource,
  stripTicketHtmlToText,
  ticketPatchForCreatedLead,
} from "./ticketToLead.ts";

const baseTicket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "tck-1",
  ticketNumber: "TCK-0042",
  subject: "Need custom ERP integration module",
  description: "<p>Client asks for <b>ERP sync</b><br>Budget TBD</p>",
  status: "open",
  priority: "high",
  type: "feature",
  reporterName: "Jana Kováčová",
  reporterEmail: "jana@acme.sk",
  reporterPhone: "+421900111222",
  assignedUsers: ["Martin"],
  createdAt: "2026-11-29 10:00:00",
  ...over,
});

test("resolveTicketLeadSource prefers matching support/ticket source and falls back to 'ticket'", () => {
  assert.equal(resolveTicketLeadSource(["web", "Podpora", "referral"]), "Podpora");
  assert.equal(resolveTicketLeadSource(["web", "Support Ticket"]), "Support Ticket");
  assert.equal(resolveTicketLeadSource(["web", "referral"]), "ticket");
  assert.equal(resolveTicketLeadSource(undefined), "ticket");
});

test("buildLeadFromTicket creates an unpaired pipeline lead with HTML-stripped interestNote and timeline", () => {
  const lead = buildLeadFromTicket({
    ticket: baseTicket(),
    leadStates: ["Nový", "Kontaktovaný"],
    leadSources: ["Web", "Ticket"],
    currentUserName: "Erik",
    language: "en",
    now: 1700000000000,
  });

  assert.equal(lead.id, "lead-1700000000000");
  assert.equal(lead.name, "Need custom ERP integration module");
  assert.equal(lead.status, "Nový");
  assert.equal(lead.source, "Ticket");
  assert.equal(lead.owner, "Martin");
  assert.equal(lead.clientType, "person");
  assert.equal(lead.clientId, undefined);
  assert.equal(lead.email, "jana@acme.sk");
  assert.equal(lead.phone, "+421900111222");
  assert.equal(lead.value, 0);
  assert.equal(
    lead.interestNote,
    "[TCK-0042] Need custom ERP integration module\n\nClient asks for ERP sync\nBudget TBD",
  );
  assert.equal(lead.timeline?.length, 1);
  assert.match(lead.timeline![0].title, /TCK-0042/);
  assert.equal(lead.timeline![0].author, "Erik");
});

test("buildLeadFromTicket links clientId and inherits clientType/city from paired company client", () => {
  const companyClient: Lead = {
    id: "client-99",
    name: "ACME s.r.o.",
    city: "Košice",
    clientType: "business",
    status: "accepted",
    source: "web",
    owner: "Erik",
    value: 5000,
    adjustment: 100,
    createdAt: "2026-01-01",
    email: "info@acme.sk",
    phone: "+421900000000",
  };
  const lead = buildLeadFromTicket({
    ticket: baseTicket({ clientId: "client-99", leadId: "client-99" }),
    pairedRecord: companyClient,
    currentUserName: "Erik",
    language: "sk",
    now: 1700000000001,
  });

  assert.equal(lead.clientId, "client-99");
  assert.equal(lead.clientType, "business");
  assert.equal(lead.city, "Košice");
  assert.equal(lead.contactPerson, "Jana Kováčová");
  // Reporter email/phone takes precedence when present on ticket
  assert.equal(lead.email, "jana@acme.sk");
  assert.equal(lead.phone, "+421900111222");
});

test("buildLeadFromTicket falls back cleanly when subject is blank and project supplies clientId", () => {
  const project = { id: "proj-1", clientId: "client-55" } as Project;
  const lead = buildLeadFromTicket({
    ticket: baseTicket({ subject: "   ", title: "", reporterName: "" }),
    project,
    now: 1700000000002,
  });

  assert.equal(lead.name, "TCK-0042");
  assert.equal(lead.clientType, "business");
  assert.equal(lead.clientId, "client-55");
});

test("ticketPatchForCreatedLead sets both leadId and clientId only when unpaired", () => {
  assert.deepEqual(
    ticketPatchForCreatedLead({ leadId: null, clientId: null }, { id: "lead-1" }, null),
    { leadId: "lead-1", clientId: "lead-1" },
  );

  const client = { id: "client-99" } as Lead;
  assert.deepEqual(
    ticketPatchForCreatedLead({ leadId: "client-99", clientId: "client-99" }, { id: "lead-2" }, client),
    { leadId: "lead-2" },
  );
});

test("stripTicketHtmlToText decodes entities and normalizes whitespace", () => {
  assert.equal(
    stripTicketHtmlToText("<p>A &amp; B</p><p>Line 2</p>"),
    "A & B\nLine 2",
  );
  assert.equal(stripTicketHtmlToText(null), "");
});
