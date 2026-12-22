'use strict';
/* Target path of a converted file. */
const path = require('path');
const F = require('../shared/formats');

function outputFor(item, profile, opts) {
  const ext = F.CONTAINERS[profile.container].ext;
  const base = path.basename(item.path, path.extname(item.path));
  let dir = path.dirname(item.path);
  if (opts.outputDir) {
    dir = opts.outputDir;
    if (opts.keepStructure && item.baseFolder) {
      const rel = path.relative(item.baseFolder, path.dirname(item.path));
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) dir = path.join(opts.outputDir, rel);
    }
  }
  const suffix = (opts.suffix || '').replace(/[<>:"/\\|?*]/g, '');
  return path.join(dir, `${base}${suffix}.${ext}`);
}

module.exports = { outputFor };
