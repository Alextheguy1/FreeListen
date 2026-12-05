const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Keep references portable between a Docker container and a music server.
// A failed refresh must never overwrite a previously complete playlist.
function exportPlaylist(root, { name, id, records }) {
  if (typeof id !== "string" || !/^[A-Za-z0-9]{1,64}$/.test(id)) {
    throw new Error("Invalid playlist ID");
  }
  const realRoot = fs.realpathSync(root);
  const folder = path.join(realRoot, "Playlists");
  fs.mkdirSync(folder, { recursive: true });
  if (fs.realpathSync(folder) !== folder) throw new Error("Unsafe playlist folder");
  const clean = String(name || "Playlist").replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .trim().replace(/^[. ]+|[. ]+$/g, "").slice(0, 50).trim() || "Playlist";
  const paths = [];
  for (const record of records) {
    if (!record || !["completed", "skipped"].includes(record.status) || !record.libraryPath) continue;
    if (path.isAbsolute(record.libraryPath) || /[\r\n]/.test(record.libraryPath)) continue;
    const absolute = path.resolve(realRoot, record.libraryPath);
    if (!absolute.startsWith(realRoot + path.sep)) continue;
    try {
      const real = fs.realpathSync(absolute);
      if (!real.startsWith(realRoot + path.sep) || !fs.statSync(real).isFile()) continue;
      paths.push(path.relative(folder, absolute).split(path.sep).join("/"));
    } catch { /* Missing/deleted file: leave it out and report a partial export. */ }
  }
  if (!paths.length) throw new Error("No available tracks to export");
  const missing = records.length - paths.length;
  const filename = `${clean} [${id}]${missing ? ".partial" : ""}.m3u`;
  const target = path.join(folder, filename);
  const temp = path.join(folder, `.playlist-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, ["#EXTM3U", ...paths, ""].join("\n"), { encoding: "utf8", flag: "wx" });
    fs.renameSync(temp, target);
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
  return { filename: `Playlists/${filename}`, missing, count: paths.length };
}

// Track completions independently of the bounded Activity history.
function createCompletionTracker() {
  const waiters = new WeakMap();
  function wait(record) {
    if (record.finishedAt != null) return Promise.resolve(record);
    let entry = waiters.get(record);
    if (!entry) {
      let resolve;
      const promise = new Promise(r => { resolve = r; });
      entry = { promise, resolve };
      waiters.set(record, entry);
    }
    return entry.promise;
  }
  function finish(record) {
    const entry = waiters.get(record);
    if (entry) { waiters.delete(record); entry.resolve(record); }
  }
  return { wait, finish };
}

module.exports = { exportPlaylist, createCompletionTracker };
