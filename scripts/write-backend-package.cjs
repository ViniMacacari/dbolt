const fs = require('fs');
const path = require('path');

const outputDir = path.join(__dirname, '..', 'dist-electron');
const packageJsonPath = path.join(outputDir, 'package.json');
const rootPackageJsonPath = path.join(__dirname, '..', 'package.json');
const appInfoPath = path.join(outputDir, 'app-info.json');
const rootPackage = JSON.parse(fs.readFileSync(rootPackageJsonPath, 'utf8'));
const releaseChannel = process.env.DBOLT_RELEASE_CHANNEL === 'beta' ? 'beta' : 'stable';
const baseProductName = rootPackage.build?.productName ?? rootPackage.name;

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(
  packageJsonPath,
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
  'utf8'
);
fs.writeFileSync(
  appInfoPath,
  JSON.stringify({
    name: rootPackage.name,
    productName: releaseChannel === 'beta' ? `${baseProductName} Beta` : baseProductName,
    version: rootPackage.version,
    channel: releaseChannel
  }, null, 2) + '\n',
  'utf8'
);
