import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');

function hasEsbuild() {
  try {
    execSync('npx --no-install esbuild --version', { cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function minifyHtml(html) {
  return html
    .replace(/<!--(?!\[if)[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .trim();
}

try {
  // Validate JavaScript entrypoints.
  const jsFiles = ['server.js', 'main.js', 'media.config.js'];
  for (const file of jsFiles) {
    if (fs.existsSync(path.join(root, file))) {
      execSync(`node --check "${file}"`, { cwd: root, stdio: 'inherit' });
    }
  }

  // Start with a clean production directory.
  fs.mkdirSync(publicDir, { recursive: true });
  for (const entry of fs.readdirSync(publicDir)) {
    fs.rmSync(path.join(publicDir, entry), { recursive: true, force: true });
  }

  const useEsbuild = hasEsbuild();

  // Process root frontend entrypoint files.
  const copyOnlyRootFiles = ['robots.txt', 'sitemap.xml'];
  for (const file of copyOnlyRootFiles) {
    const src = path.join(root, file);
    if (fs.existsSync(src) && fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(publicDir, file));
    }
  }

  // Minify or copy HTML.
  const indexSrc = path.join(root, 'index.html');
  if (fs.existsSync(indexSrc)) {
    const rawHtml = fs.readFileSync(indexSrc, 'utf8');
    fs.writeFileSync(path.join(publicDir, 'index.html'), minifyHtml(rawHtml), 'utf8');
  }

  // Minify CSS & bundle/minify JS with esbuild when available, else copy verbatim.
  const codeAssets = ['style.css', 'main.js', 'media.config.js'];
  for (const file of codeAssets) {
    const src = path.join(root, file);
    const dest = path.join(publicDir, file);
    if (!fs.existsSync(src)) continue;
    if (useEsbuild) {
      const bundleFlag = file === 'main.js' ? ' --bundle --format=esm' : '';
      execSync(
        `npx --no-install esbuild "${src}"${bundleFlag} --minify --outfile="${dest}"`,
        { cwd: root, stdio: 'inherit' }
      );
    } else {
      fs.copyFileSync(src, dest);
    }
  }

  // Copy every required asset directory recursively (include src/ only if unbundled).
  const assetDirs = useEsbuild
    ? ['assets', 'frames', 'team', 'work']
    : ['assets', 'frames', 'src', 'team', 'work'];
  for (const dir of assetDirs) {
    const src = path.join(root, dir);
    if (fs.existsSync(src) && fs.statSync(src).isDirectory()) {
      fs.cpSync(src, path.join(publicDir, dir), { recursive: true, force: true });
      console.log(`Copied ${dir}/`);
    }
  }

  // Copy root-level PDF documents.
  for (const file of fs.readdirSync(root)) {
    const src = path.join(root, file);
    if (fs.statSync(src).isFile() && path.extname(file).toLowerCase() === '.pdf') {
      fs.copyFileSync(src, path.join(publicDir, file));
      console.log(`Copied ${file}`);
    }
  }

  // Disable Jekyll processing for GitHub Pages deployments.
  fs.writeFileSync(path.join(publicDir, '.nojekyll'), '');

  // Verify the production entrypoint.
  if (!fs.existsSync(path.join(publicDir, 'index.html'))) {
    throw new Error('Production index.html is missing!');
  }

  console.log(`Build completed successfully (minification: ${useEsbuild ? 'esbuild' : 'html-only'}).`);
  console.log('Production output:', publicDir);
} catch (err) {
  console.error('Build failed:', err);
  process.exit(1);
}
