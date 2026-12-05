const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { exportPlaylist, createCompletionTracker } = require("../playlist-export");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "freelisten-playlist-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ["Artist/Album/01 - Café.flac", "Other/Track.mp3"]) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, "test");
  }
  return root;
}
const first = { status: "completed", libraryPath: "Artist/Album/01 - Café.flac" };
const second = { status: "skipped", libraryPath: "Other/Track.mp3" };

test("writes UTF-8 relative paths in playlist order, including existing tracks and repeats", t => {
  const root = fixture(t);
  const result = exportPlaylist(root, { name: "My mix", id: "abc123", records: [second, first, second] });
  assert.equal(result.missing, 0);
  assert.equal(result.count, 3);
  assert.equal(fs.readFileSync(path.join(root, result.filename), "utf8"),
    "#EXTM3U\n../Other/Track.mp3\n../Artist/Album/01 - Café.flac\n../Other/Track.mp3\n");
});

test("partial refresh does not overwrite the complete file", t => {
  const root = fixture(t);
  const full = exportPlaylist(root, { name: "Mix", id: "abc", records: [first, second] });
  const original = fs.readFileSync(path.join(root, full.filename), "utf8");
  const partial = exportPlaylist(root, { name: "Mix", id: "abc", records: [first, { status: "failed" },
    { status: "completed", libraryPath: "Missing.mp3" }] });
  assert.equal(partial.missing, 2);
  assert.match(partial.filename, /\.partial\.m3u$/);
  assert.equal(fs.readFileSync(path.join(root, full.filename), "utf8"), original);
});

test("rejects unsafe IDs and excludes escaping paths", t => {
  const root = fixture(t);
  assert.throws(() => exportPlaylist(root, { name: "x", id: "../x", records: [first] }), /Invalid/);
  assert.throws(() => exportPlaylist(root, { name: "x", id: "abc", records: [{ status: "completed", libraryPath: "../outside.mp3" }] }), /No available/);
  const result = exportPlaylist(root, { name: "../../Mix: name", id: "abc", records: [first] });
  assert.equal(result.filename, "Playlists/Mix name [abc].m3u");
  assert.ok(fs.existsSync(path.join(root, result.filename)));
});

test("rejects a symlinked playlist directory", { skip: process.platform === "win32" }, t => {
  const root = fixture(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "playlist-outside-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.symlinkSync(outside, path.join(root, "Playlists"), "dir");
  assert.throws(() => exportPlaylist(root, { name: "x", id: "abc", records: [first] }), /Unsafe/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("waits for shared jobs, keeps order, and handles already completed records", async () => {
  const tracker = createCompletionTracker();
  const a = { finishedAt: null }, b = { finishedAt: null }, c = { finishedAt: 1 };
  const result = Promise.all([tracker.wait(a), tracker.wait(b), tracker.wait(a), tracker.wait(c)]);
  b.finishedAt = 2; tracker.finish(b);
  a.finishedAt = 3; tracker.finish(a);
  assert.deepEqual(await result, [a, b, a, c]);
});
