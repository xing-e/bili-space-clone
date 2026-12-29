import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';

const source = path.resolve('release/BiliSpaceClone-Windows-x64');
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const out = path.resolve(`release/BiliSpaceClone-Windows-x64-v${version}.zip`);
if (!fs.existsSync(source)) throw new Error('staging folder missing');
const output = fs.createWriteStream(out);
const archive = archiver('zip', { zlib: { level: 6 } });
output.on('close', () => console.log(`zip created: ${out} (${(archive.pointer() / 1024 / 1024).toFixed(1)} MB)`));
output.on('error', (error) => { throw error; });
archive.on('warning', (error) => { if (error.code !== 'ENOENT') throw error; });
archive.on('error', (error) => { throw error; });
archive.pipe(output);
archive.directory(source, 'BiliSpaceClone-Windows-x64');
await archive.finalize();
