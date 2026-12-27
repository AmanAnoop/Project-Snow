// The build normally fetches the app's font from Google. In the browser tests it gets this instead, so nothing is fetched.
module.exports = new Proxy({}, {
  get: () => `/* latin */
@font-face { font-family: 'Geist'; font-style: normal; font-weight: 100 900; font-display: swap; src: url(stand-in.woff2) format('woff2'); unicode-range: U+0000-00FF; }`,
});
