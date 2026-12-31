const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const scoringSrc = path.join(root, 'shared', 'scoringEngine.js');
const defaultsSrc = path.join(root, 'shared', 'defaults.js');

const scoringTargets = [
  'miniprogram/utils/scoringEngine.js',
  'cloudfunctions/initLeague/scoringEngine.js',
  'cloudfunctions/checkinService/scoringEngine.js',
  'cloudfunctions/pondService/scoringEngine.js',
  'cloudfunctions/matchService/scoringEngine.js',
  'cloudfunctions/seasonService/scoringEngine.js'
];

const defaultsTargets = [
  'miniprogram/utils/defaults.js',
  'cloudfunctions/initLeague/defaults.js',
  'cloudfunctions/pondService/defaults.js',
  'cloudfunctions/checkinService/defaults.js'
];

function copyTo(src, relTargets) {
  for (const rel of relTargets) {
    const dest = path.join(root, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

copyTo(scoringSrc, scoringTargets);
copyTo(defaultsSrc, defaultsTargets);
console.log('Synced shared modules to miniprogram and cloudfunctions.');
