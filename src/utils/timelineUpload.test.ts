import assert from "node:assert/strict";
import test from "node:test";
import { TIMELINE_UPLOAD_ACCEPT, dragHasFiles, formatUploadSize, mergePickedFiles } from "./timelineUpload.ts";

const MB = 1024 * 1024;
const file = (name: string, size: number) => ({ name, size });

test("picked files are appended, a duplicate (same name and size) is not added twice", () => {
  const existing = [file("scan.pdf", 2 * MB)];
  const { files, tooBig } = mergePickedFiles(existing, [file("scan.pdf", 2 * MB), file("photos.zip", 10 * MB)]);
  assert.deepEqual(files.map(f => f.name), ["scan.pdf", "photos.zip"]);
  assert.deepEqual(tooBig, []);
});

test("a file with the same name but another size is a different file", () => {
  const { files } = mergePickedFiles([file("scan.pdf", 2 * MB)], [file("scan.pdf", 3 * MB)]);
  assert.equal(files.length, 2);
});

test("files over the limit are reported and left out, the rest still go in", () => {
  const { files, tooBig } = mergePickedFiles([], [file("huge.zip", 65 * MB), file("ok.pdf", MB)], 64);
  assert.deepEqual(files.map(f => f.name), ["ok.pdf"]);
  assert.deepEqual(tooBig.map(f => f.name), ["huge.zip"]);
});

test("a file exactly at the limit is accepted", () => {
  const { files } = mergePickedFiles([], [file("edge.zip", 64 * MB)], 64);
  assert.equal(files.length, 1);
});

test("only a drag that carries files counts", () => {
  assert.equal(dragHasFiles(["Files", "application/x-moz-file"]), true);
  assert.equal(dragHasFiles(["text/plain"]), false);
  assert.equal(dragHasFiles([]), false);
  assert.equal(dragHasFiles(null), false);
});

test("ZIP archives can be picked", () => {
  assert.ok(TIMELINE_UPLOAD_ACCEPT.split(",").includes(".zip"));
});

test("sizes keep the format the timeline has always stored", () => {
  assert.equal(formatUploadSize(1.5 * MB), "1.50 MB");
});
