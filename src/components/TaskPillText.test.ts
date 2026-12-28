import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTaskTokens, type MentionEntity } from "./taskPillTokens.ts";

test("parseTaskTokens returns empty array for empty text", () => {
    assert.deepEqual(parseTaskTokens(""), []);
});

test("parseTaskTokens fast-paths plain text without touching knownEntities", () => {
    let reads = 0;
    const trapEntities = new Proxy([] as MentionEntity[], {
        get(target, prop, receiver) {
            reads += 1;
            return Reflect.get(target, prop, receiver);
        },
    });
    const tokens = parseTaskTokens("Call client about invoice next Tuesday", trapEntities);
    assert.deepEqual(tokens, [{ kind: "text", text: "Call client about invoice next Tuesday" }]);
    assert.equal(reads, 0);
});

test("parseTaskTokens parses hashtags without touching knownEntities", () => {
    let reads = 0;
    const trapEntities = new Proxy([] as MentionEntity[], {
        get(target, prop, receiver) {
            reads += 1;
            return Reflect.get(target, prop, receiver);
        },
    });
    const tokens = parseTaskTokens("Ship #v1-release for #client_review\nDone", trapEntities);
    assert.deepEqual(tokens, [
        { kind: "text", text: "Ship " },
        { kind: "tag", text: "#v1-release", tag: "v1-release" },
        { kind: "text", text: " for " },
        { kind: "tag", text: "#client_review", tag: "client_review" },
        { kind: "newline", text: "\n" },
        { kind: "text", text: "Done" },
    ]);
    assert.equal(reads, 0);
});

test("parseTaskTokens matches multi-word entities longest-first and underscore forms", () => {
    const entities: MentionEntity[] = [
        { id: "c1", name: "Novák", type: "lead" },
        { id: "c2", name: "Novák Stavby s.r.o.", type: "client" },
        { id: "u1", name: "   ", type: "user" },
        { id: "u2", name: "Anna Kováčová", type: "user" },
    ];
    const tokens = parseTaskTokens("Ping @Novák Stavby s.r.o., check @Anna_Kováčová and email user@example.com", entities);
    assert.deepEqual(tokens, [
        { kind: "text", text: "Ping " },
        {
            kind: "mention",
            text: "@Novák Stavby s.r.o.",
            mentionName: "Novák Stavby s.r.o.",
            entity: entities[1],
        },
        { kind: "text", text: ", check " },
        {
            kind: "mention",
            text: "@Anna_Kováčová",
            mentionName: "Anna Kováčová",
            entity: entities[3],
        },
        { kind: "text", text: " and email user@example.com" },
    ]);
});

test("parseTaskTokens caches sorted entity list per array reference via WeakMap", () => {
    const entities: MentionEntity[] = [];
    let nameReads = 0;
    const tracked: MentionEntity = {
        id: "1",
        type: "client",
        get name() {
            nameReads += 1;
            return "Acme Corp";
        },
    };
    entities.push(tracked);
    entities.push({ id: "2", name: "Acme", type: "lead" });

    // First call populates WeakMap and sorts
    const first = parseTaskTokens("Meet @Acme Corp", entities);
    assert.equal(first[1]?.kind, "mention");
    if (first[1]?.kind === "mention") {
        assert.equal(first[1].entity?.id, "1");
    }
    const readsAfterFirst = nameReads;

    // Second call with the same array reference reuses the cached sorted order
    // (still reads name while matching, but does not re-filter/re-sort!)
    const readsBeforeSecond = nameReads;
    const second = parseTaskTokens("Call @Acme!", entities);
    assert.equal(second[1]?.kind, "mention");
    if (second[1]?.kind === "mention") {
        assert.equal(second[1].entity?.id, "2");
    }
    const secondCallReads = nameReads - readsBeforeSecond;
    assert.ok(
        secondCallReads < readsAfterFirst,
        `expected cached call to read name fewer times (${secondCallReads} vs ${readsAfterFirst})`,
    );
});

test("parseTaskTokens preserves fallback mention lookup for unknown @tokens", () => {
    const entities: MentionEntity[] = [
        { id: "c1", name: "Beta", type: "client" },
    ];
    const tokens = parseTaskTokens("Ask @someone.else and @Beta/team", entities);
    assert.deepEqual(tokens, [
        { kind: "text", text: "Ask " },
        { kind: "mention", text: "@someone.else", mentionName: "someone.else", entity: undefined },
        { kind: "text", text: " and " },
        { kind: "mention", text: "@Beta", mentionName: "Beta", entity: entities[0] },
        { kind: "text", text: "/team" },
    ]);
});
