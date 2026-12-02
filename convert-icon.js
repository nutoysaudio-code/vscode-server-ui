const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

async function convertSvgToPng() {
  const svgPath = path.join(__dirname, 'assets', 'icon.svg');
  const pngPath = path.join(__dirname, 'assets', 'icon.png');
  
  if (!fs.existsSync(svgPath)) {
    console.error('SVG file not found:', svgPath);
    process.exit(1);
  }
  
  const svgBuffer = fs.readFileSync(svgPath);
  
  await sharp(svgBuffer)
    .resize(128, 128)
    .png()
    .toFile(pngPath);
  
  console.log('PNG icon created at:', pngPath);
  console.log('Size:', fs.statSync(pngPath).size, 'bytes');
}

convertSvgToPng().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});