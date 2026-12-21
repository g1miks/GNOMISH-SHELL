// The shell's texts (renderer/texts.js) for the main process and its threads, in the language set in prefs.json.
const texts = require('./renderer/texts');
const prefs = require('./prefs');

const lang = () => prefs.read().language;
const tr = (key, ...args) => texts.text(lang(), key, ...args);

module.exports = { tr, lang, text: texts.text, LANGS: Object.keys(texts.LANGS) };
