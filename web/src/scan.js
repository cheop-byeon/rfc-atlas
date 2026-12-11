// Spec drift in the browser: find RFC mentions in local files or pasted text.
// Files are read with the File API in this tab; nothing is uploaded anywhere.
// The rules match rfc_atlas/scan.py so the browser and the CLI give the same answer.

const MENTION = /(?<![A-Za-z0-9])rfc[\s#:_-]{0,2}0*(\d{1,5})(?![0-9A-Za-z])/gi;
const MEDIA_TYPE = /(?:message|text|application)\/[a-z0-9.+-]*$/i; // "message/rfc822" names a format
const SKIP_DIRS = new Set([
  ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", "dist", "build",
  ".tox", ".mypy_cache", "site-packages", "vendor", "third_party", "third-party",
]);
const MAX_FILE_BYTES = 2_000_000;

export function mentionsInText(text, path, into = new Map()) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const seen = new Set(); // one mention per RFC per line
    for (const m of line.matchAll(MENTION)) {
      const id = `RFC${Number(m[1])}`;
      if (seen.has(id) || MEDIA_TYPE.test(line.slice(0, m.index))) continue;
      seen.add(id);
      if (!into.has(id)) into.set(id, []);
      into.get(id).push({ path, line: i + 1, text: line.trim().slice(0, 160) });
    }
  });
  return into;
}

function skipped(path, includeTests) {
  const parts = path.split("/");
  if (parts.some((p) => SKIP_DIRS.has(p))) return true;
  if (!includeTests && parts.slice(0, -1).some((p) => p === "test" || p === "tests" || p.startsWith("test_"))) return true;
  if (!includeTests && parts.at(-1).startsWith("test_")) return true;
  return false;
}

async function readText(file) {
  if (file.size > MAX_FILE_BYTES) return null;
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (head.includes(0)) return null; // binary
  return file.text();
}

// files: [{ file: File, path: string }]
export async function scanFiles(files, { includeTests = false, onProgress = () => {} } = {}) {
  const found = new Map();
  let read = 0;
  let i = 0;
  for (const { file, path } of files) {
    i++;
    if (skipped(path, includeTests)) continue;
    const text = await readText(file).catch(() => null);
    if (text == null) continue;
    read++;
    mentionsInText(text, path, found);
    if (i % 200 === 0) onProgress(i, files.length);
  }
  return { found, read };
}

// From an <input type=file webkitdirectory>: paths are relative to the chosen folder's parent.
export function filesFromInput(fileList) {
  const list = [...fileList];
  const strip = (p) => p.split("/").slice(1).join("/") || p;
  return {
    name: list[0]?.webkitRelativePath?.split("/")[0] || "files",
    files: list.map((f) => ({ file: f, path: strip(f.webkitRelativePath || f.name) })),
  };
}

// From a drag and drop of folders and/or files.
export async function filesFromDrop(dataTransfer) {
  const entries = [...dataTransfer.items].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  const out = [];
  const readAll = (reader) =>
    new Promise((resolve, reject) => {
      const all = [];
      const next = () =>
        reader.readEntries((batch) => (batch.length ? (all.push(...batch), next()) : resolve(all)), reject);
      next();
    });
  // Paths are relative to a dropped folder (its own name left out), like the CLI.
  async function walk(entry, prefix, isRoot) {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ file, path: prefix ? `${prefix}/${entry.name}` : entry.name });
    } else if (entry.isDirectory) {
      if (!isRoot && SKIP_DIRS.has(entry.name)) return;
      const inner = isRoot ? "" : prefix ? `${prefix}/${entry.name}` : entry.name;
      for (const child of await readAll(entry.createReader())) await walk(child, inner, false);
    }
  }
  for (const e of entries) await walk(e, "", entries.length === 1 && e.isDirectory);
  const name = entries.length === 1 ? entries[0].name : `${entries.length} items`;
  return { name, files: out };
}
