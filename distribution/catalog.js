'use strict';

const path = require('node:path');

const catalog = require('./catalog.json');
if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.formats) ||
    catalog.formats.some(id => typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) ||
    new Set(catalog.formats).size !== catalog.formats.length) {
  throw new Error('distribution/catalog.json has an unsupported or invalid format list');
}

const formats = catalog.formats.map(id => {
  const format = require(path.join(__dirname, 'formats', id, 'format.json'));
  if (format.id !== id) throw new Error(`format module id mismatch: expected ${id}, found ${format.id}`);
  return format;
});
const formatsById = new Map(formats.map(format => [format.id, format]));

function formatById(id) {
  return formatsById.get(id);
}

function releaseFormats() {
  return formats.filter(format => format.distribution === 'public' && format.build.state === 'enabled');
}

function expandVersion(value, version) {
  return value === null ? null : value.replaceAll('{version}', version);
}

function outputFiles(format, version) {
  const artifacts = format.artifacts;
  return [...new Set([
    artifacts.primary,
    ...artifacts.related,
    ...artifacts.manifests
  ].filter(Boolean).map(file => expandVersion(file, version)))];
}

module.exports = { catalog, formats, formatById, releaseFormats, expandVersion, outputFiles };
