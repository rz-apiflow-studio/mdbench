import fs from 'node:fs/promises';
import path from 'node:path';

async function main() {
  const siteDir = path.resolve('site');
  const required = ['index.html', 'styles.css', 'app.js', 'favicon.svg', 'apple-touch-icon.png', 'og-card.png', 'data/benchmark.json', 'robots.txt', 'sitemap.xml'];
  for (const rel of required) {
    const full = path.join(siteDir, rel);
    const stat = await fs.stat(full);
    if (stat.size === 0) throw new Error(`Empty site asset: ${rel}`);
  }
  const js = await fs.readFile(path.join(siteDir, 'app.js'), 'utf8');
  if (/\beval\s*\(|new Function\s*\(/.test(js)) {
    throw new Error('Forbidden eval/new Function detected in site/app.js');
  }
  const html = await fs.readFile(path.join(siteDir, 'index.html'), 'utf8');
  if (!html.includes('https://mdbench.continuumspec.com')) {
    throw new Error('Canonical URL missing in site/index.html');
  }
  const bench = JSON.parse(await fs.readFile(path.join(siteDir, 'data/benchmark.json'), 'utf8'));
  if (bench.totalScrapes !== 504 || bench.providers.length !== 9 || bench.urls.length !== 28) {
    throw new Error(`Unexpected benchmark counts: scrapes=${bench.totalScrapes} providers=${bench.providers.length} urls=${bench.urls.length}`);
  }
  console.log(`Site verification PASSED: ${required.length} assets, 0 eval(), ${bench.totalScrapes} scrapes ready.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
