const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const configPath = path.join(app.getPath('userData'), 'server-config.json');

function getServerUrl() {
  try {
    const data = fs.readFileSync(configPath, 'utf-8');
    return JSON.parse(data).url || null;
  } catch {
    return null;
  }
}

function setServerUrl(url) {
  fs.writeFileSync(configPath, JSON.stringify({ url }), 'utf-8');
}

function clearServerUrl() {
  if (fs.existsSync(configPath)) fs.unlinkSync(configPath);
}

module.exports = { getServerUrl, setServerUrl, clearServerUrl };
