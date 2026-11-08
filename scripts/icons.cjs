// Renders public/icon.svg to the PNG sizes phones need.
const { chromium } = require("playwright");
const fs = require("fs");
(async () => {
  const svg = fs.readFileSync(__dirname + "/../public/icon.svg", "utf8");
  const b = await chromium.launch();
  for (const size of [192, 512]) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    await p.setContent(`<style>body{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${svg}`);
    await p.screenshot({ path: `${__dirname}/../public/icon-${size}.png`, omitBackground: true });
  }
  await b.close();
})();
