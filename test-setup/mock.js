// test only: answer DuckDuckGo and example.org without the internet
const dns = require('node:dns').promises;
const realLookup = dns.lookup;
dns.lookup = async (h, o) => (/duckduckgo\.com$|example\.org$/.test(h) ? [{ address: '93.184.216.34', family: 4 }] : realLookup(h, o));
const realFetch = global.fetch;
const DDG = `<div class="result"><h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fstory&amp;rut=abc">Sweden <b>news</b> today &amp; more</a></h2>
<a class="result__snippet" href="x">Trains are <b>delayed</b> in Stockholm.</a></div>
<div class="result"><a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=ads.com">AD</a></div>
<div class="result"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.svt.se%2Fnyheter">SVT Nyheter</a><a class="result__snippet">Latest from SVT.</a></div>`;
const PAGE = `<html><head><title>Big story</title><script>evil()</script></head><body><nav>menu</nav><article><h1>Big story</h1><p>${'Trains were delayed. '.repeat(40)}</p><ul><li>Point A</li><li>Point B &amp; C</li></ul></article><footer>foot</footer></body></html>`;
global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('duckduckgo.com')) return new Response(DDG, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  if (u.startsWith('https://example.org/')) return new Response(PAGE, { status: 200, headers: { 'content-type': 'text/html' } });
  return realFetch(url, opts);
};
