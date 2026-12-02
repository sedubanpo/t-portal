import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const html = read('index.html');
const css = read('portal-home.css');
const svg = read('favicon.svg');
const loadingCss = read('portal-checkout-insights.css');

assert.match(html, /<meta name="theme-color" content="#ffffff">/);
const brandUrl = html.match(/<link rel="icon" type="image\/svg\+xml" href="(\.\/favicon\.svg\?v=\d+)">/)?.[1];
assert.ok(brandUrl, 'the tab icon must reference the versioned portal vector');
assert.ok(html.includes(`<link rel="shortcut icon" type="image/svg+xml" href="${brandUrl}">`));
assert.ok(html.includes(`<div id="portal-auth-gate"><img src="${brandUrl}"`));
assert.ok(html.includes(`<img id="portal-brand-logo" src="${brandUrl}"`));
assert.ok(html.includes(`--portal-logo-url: url('${brandUrl}')`));
assert.match(css, /\.ph-logo\{[^}]*var\(--portal-logo-url\)/);
assert.match(html, /class="portal-loading-mark"/);
assert.match(loadingCss, /\.portal-loading-mark\{[^}]*var\(--portal-logo-url\)/);
assert.doesNotMatch(html, /setProperty\(['"]--portal-logo-url|setPortalFavicon\(/);
assert.match(svg, /viewBox="0 0 64 64"/);
assert.equal(svg.match(/<path\b/g)?.length, 1, 'use one continuous silhouette');
assert.match(svg, /fill-rule="evenodd"/);
console.log('PASS shared portal logo on sign-in, workspace, loading screen and browser tab');
