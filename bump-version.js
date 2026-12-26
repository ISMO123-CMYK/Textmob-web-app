// Version bump helper for Textmob mobile builds.
//
//   node bump-version.js            → bump minor (1.0 → 1.1, 1.1 → 1.2, ...)
//   node bump-version.js major      → bump major (1.9 → 2.0)
//   node bump-version.js patch      → bump patch (1.0.0 → 1.0.1)
//   node bump-version.js 1.5        → set the exact version (e.g. 1.7)
//
// Run once per release, before building APK and AAB artifacts.
// Update the generated native project too when it exists.

const fs = require('fs');
const path = require('path');

const APP_JSON = path.join(__dirname, 'mobile', 'app.json');
const PKG_JSON = path.join(__dirname, 'mobile', 'package.json');

const GRADLE = path.join(__dirname, 'mobile', 'android', 'app', 'build.gradle');

function compareVersions(a, b) {
  const left = splitVersion(a);
  const right = splitVersion(b);
  return (left[0] - right[0]) || (left[1] - right[1]) || ((left[2] || 0) - (right[2] || 0));
}

function fail(msg) {
  console.error('Error:', msg);
  process.exit(1);
}

function splitVersion(v) {
  return String(v || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

function formatVersion(parts) {
  const p = parts.slice(0, 3);
  while (p.length < 2) p.push(0);
  return p.join('.');
}

// Rewrite a single `"key": value` occurrence in place instead of running the
// whole file through JSON.stringify. JSON.stringify would reflow hand-written
// formatting (e.g. package.json's one-line `exclude` array) and turn a 1-line
// version bump into a noisy multi-line diff. Returns null if the key is absent
// or the result is not valid JSON, so callers can fall back to a re-serialise.
function replaceField(raw, key, literal) {
  const re = new RegExp('("' + key + '"\\s*:\\s*)("[^"]*"|-?\\d+(?:\\.\\d+)?)');
  if (!re.test(raw)) return null;
  const out = raw.replace(re, '$1' + literal);
  try {
    JSON.parse(out);
    return out;
  } catch (e) {
    return null;
  }
}

function emit(raw, fields, parsed) {
  let out = raw;
  for (let i = 0; i < fields.length; i++) {
    const next = replaceField(out, fields[i][0], fields[i][1]);
    if (next === null) {
      out = null;
      break;
    }
    out = next;
  }
  if (out !== null) return out;
  return JSON.stringify(parsed, null, 2) + '\n';
}

function main() {
  const arg = (process.argv[2] || 'minor').toLowerCase();
  const appRaw = fs.readFileSync(APP_JSON, 'utf8');
  const pkgRaw = fs.readFileSync(PKG_JSON, 'utf8');

  let app;
  let pkg;
  try {
    app = JSON.parse(appRaw);
    pkg = JSON.parse(pkgRaw);
  } catch (e) {
    fail('Could not parse JSON: ' + e.message);
  }

  const oldVersion = app.expo && app.expo.version ? String(app.expo.version) : pkg.version || '0.0';
  const parts = splitVersion(oldVersion);

  let nextVersion;
  if (/^\d+(\.\d+){1,2}$/.test(arg)) {
    nextVersion = formatVersion(splitVersion(arg));
    if (parts.join('.') === nextVersion) fail('Version is already ' + nextVersion + '.');
  } else if (arg === 'major') {
    parts[0]++;
    parts[1] = 0;
    nextVersion = formatVersion([parts[0], parts[1]]);
  } else if (arg === 'patch') {
    if (parts.length < 3) parts[2] = 0;
    parts[2]++;
    nextVersion = formatVersion(parts);
  } else if (arg === 'minor' || arg === '') {
    parts[1]++;
    nextVersion = formatVersion([parts[0], parts[1]]);
  } else {
    fail('Usage: node bump-version.js [major|minor|patch|<version>]');
  }

  if (nextVersion === oldVersion) fail('Version unchanged, nothing to do.');

  const oldCode = app.expo && app.expo.android && app.expo.android.versionCode
    ? parseInt(app.expo.android.versionCode, 10)
    : 1;
  const gradle = fs.existsSync(GRADLE) ? fs.readFileSync(GRADLE, 'utf8') : null;
  const namePattern = /^(\s*versionName\s+)["']([\d.]+)["']/m;
  const codePattern = /^(\s*versionCode\s+)(\d+)/m;
  const nativeName = gradle?.match(namePattern)?.[2];
  const nativeCode = gradle?.match(codePattern)?.[2];
  if (gradle !== null && (!nativeName || !nativeCode)) fail('Cannot identify native Android version fields.');
  for (const current of [oldVersion, pkg.version, nativeName]) {
    if (current && compareVersions(nextVersion, current) <= 0) fail('Version must be newer than ' + current);
  }
  const nextCode = Math.max(oldCode, Number(nativeCode || 0)) + 1;
  if (!Number.isSafeInteger(nextCode) || nextCode > 2100000000) fail('Invalid Android version code.');

  app.expo.version = nextVersion;
  if (!app.expo.android) app.expo.android = {};
  app.expo.android.versionCode = nextCode;
  pkg.version = nextVersion;

  const appOut = emit(appRaw, [
    ['version', JSON.stringify(nextVersion)],
    ['versionCode', String(nextCode)],
  ], app);
  const pkgOut = emit(pkgRaw, [['version', JSON.stringify(nextVersion)]], pkg);
  if (gradle !== null) {
    const updated = gradle.replace(namePattern, (_, prefix) => prefix + JSON.stringify(nextVersion))
      .replace(codePattern, (_, prefix) => prefix + nextCode);
    fs.writeFileSync(GRADLE, updated);
  }
  fs.writeFileSync(APP_JSON, appOut);
  fs.writeFileSync(PKG_JSON, pkgOut);

  console.log('Version bumped: ' + oldVersion + ' → ' + nextVersion);
  console.log('Android versionCode: ' + oldCode + ' → ' + nextCode);
}

main();
