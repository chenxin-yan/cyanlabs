const api = require('obsidian');
module.exports = class extends api.Plugin {
  onload() { window.probeAPI = api; }
  onunload() { delete window.probeAPI; }
};
