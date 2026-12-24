/*
 * Reads CHANGELOG.md: the text under the heading of one version, which doubles
 * as the notes of that version's GitHub release.
 */

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {string} markdown content of CHANGELOG.md
 * @param {string} version e.g. "3.7.0"
 * @returns {string | null} the section's body without its heading; null if there is none
 */
export const changelogSection = (markdown, version) => {
  const lines = markdown.split(/\r?\n/);
  // "## 3.7.0 – 2026-12-23", "## [3.7.0]" and "## v3.7.0" all count.
  const heading = new RegExp(`^##\\s+\\[?v?${escapeRegExp(version)}\\]?(\\s|$)`);
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return null;
  const length = lines.slice(start + 1).findIndex((line) => /^##\s/.test(line));
  const body = lines.slice(start + 1, length < 0 ? undefined : start + 1 + length);
  return body.join('\n').trim();
};
