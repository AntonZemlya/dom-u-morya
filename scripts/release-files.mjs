import performanceImages from '../data/performance-assets.json' with {type:'json'};
import {PREVIEW_FILES} from './preview-files.mjs';
import {CONTENT_FILES} from './content-files.mjs';
// Publication is explicit: add resources here when changing asset filenames.
export const RELEASE_FILES = Object.freeze([
  '.htaccess',
  'consent-analytics.html','privacy/config.js','privacy/core.js','privacy/metrica.js','privacy/privacy.js','privacy/privacy.css',
  'api/analytics-consent.php','api/analytics-core.php','api/analytics-document.php',
  'index.php', 'api/catalog-view.php', 'api/catalog-plan.php',
  'api/lead.php', 'api/lead-core.php', 'api/form-status.php',
  'api/lead-smtp.php', 'api/lead-delivery.php', 'api/lead-risk.php', 'api/lead-operations.php', 'api/lead-relay.php', 'api/lead-relay-rpc.php', 'api/lead-worker.php', 'api/lead-nightly.php', 'api/lead-report.php', 'api/lead-reporting.php', 'lead-captcha.js', 'api/smtp-manifest.php', 'api/lead-catalog.php',
  'privacy.html', 'consent-personal-data.html', 'index.html', 'styles.css', 'script.js', 'content-model.js', 'favicon.png',
  'favicon.ico', 'favicon.svg', 'favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png',
  ...CONTENT_FILES, ...PREVIEW_FILES,
  ...Object.values(performanceImages).flat().map(image=>image.src),
  'assets/og-project.jpg', 'assets/architecture.webp', 'assets/cta.webp',
  'assets/hero-desktop.webp', 'assets/hero-mobile.webp', 'assets/hero-tablet.webp',
  'assets/location.webp', 'assets/logo-cropped.webp', 'assets/analytics-icon.svg',
  'assets/fonts/fonts.css',
  ...Array.from({length:9},(_,i)=>`assets/fonts/font-${i+1}.woff2`),
  'assets/fonts/font-1.ttf', 'assets/fonts/font-2.ttf', 'assets/fonts/font-3.ttf',
  'assets/fonts/font-4.ttf', 'assets/fonts/font-5.ttf', 'assets/fonts/font-6.ttf',
  'assets/fonts/font-7.ttf', 'assets/fonts/font-8.ttf', 'assets/fonts/font-9.ttf',
  'assets/fonts/Newsreader.OFL.txt', 'assets/fonts/Sora.OFL.txt',
  'assets/vendor/html2canvas.min.js', 'assets/vendor/jspdf.umd.min.js',
  'assets/vendor/html2canvas.LICENSE', 'assets/vendor/jspdf.LICENSE',
]);
